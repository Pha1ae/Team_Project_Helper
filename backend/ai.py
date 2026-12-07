"""Gemini dispatch and result validation; no AI endpoint mutates project state."""

import json
import logging
import re
import urllib.request

from . import config
from .ai_scenes import BUILDERS
from .gemini_client import GeminiError, generate

LOG = logging.getLogger(__name__)


def valid(value, schema):
    t = schema['type']
    if t == 'object':
        return isinstance(value, dict) and all(k in value and valid(value[k], s) for k, s in schema['properties'].items())
    if t == 'array':
        return isinstance(value, list) and all(valid(item, schema['items']) for item in value)
    return isinstance(value, str) and ('enum' not in schema or value in schema['enum'])


def candidate_text(result):
    candidate = result['candidates'][0]
    if candidate.get('finishReason', 'STOP') != 'STOP':
        raise ValueError('Incomplete generation')
    text = ''.join(part.get('text', '') for part in candidate['content']['parts'] if not part.get('thought')).strip()
    if not text:
        raise ValueError('No response text')
    return text


def parse(result, schema):
    text = candidate_text(result)
    if schema is None:
        return {'text': text[:16000]}
    block = re.fullmatch(r'```(?:json)?\s*(.*?)\s*```', text, re.S | re.I)
    value = json.loads(block[1] if block else text)
    if not valid(value, schema):
        raise ValueError('Response does not match scene schema')
    return value


def normalize_meeting(result, members, dates):
    return {
        'summary': result['summary'].strip()[:8000],
        'decisions': [item.strip()[:1000] for item in result['decisions'][:20] if item.strip()],
        'tasks': [
            {'name': item['name'].strip()[:200], 'description': item['description'].strip()[:4000],
             'person': item['person'] if item['person'] in members else '',
             'due': item['due'] if item['due'] in dates else ''}
            for item in result['tasks'][:20] if item['name'].strip()
        ],
    }


def gemini(payload, state, *, on_retry=None):
    kind = payload.get('kind')
    if not isinstance(kind, str) or kind not in BUILDERS:
        raise GeminiError('AI_FAILED', status=400)
    english = payload.get('language') == 'en'
    scene = BUILDERS[kind](payload, state, english)
    if config.MOCK:
        result = scene.mock
    else:
        if not config.KEY or not re.fullmatch(r'[A-Za-z0-9_.-]+', config.MODEL):
            LOG.warning('Gemini configuration missing key or invalid model name')
            raise GeminiError('AI_CONFIG')
        language = 'English' if english else 'Korean'
        generation = {'maxOutputTokens': 16384}
        if scene.schema:
            generation.update(responseMimeType='application/json', responseJsonSchema=scene.schema)
        body = {'systemInstruction': {'parts': [{'text': f'Write natural-language content in {language}.\n{scene.prompt}'}]},
                'contents': scene.contents, 'generationConfig': generation}
        req = urllib.request.Request(
            f'https://generativelanguage.googleapis.com/v1beta/models/{config.MODEL}:generateContent',
            data=json.dumps(body).encode(), headers={'Content-Type': 'application/json', 'x-goog-api-key': config.KEY}, method='POST',
        )
        response = generate(req, kind=kind, on_retry=on_retry)
        try:
            result = parse(response, scene.schema)
        except (ValueError, TypeError, KeyError, AttributeError, IndexError) as error:
            LOG.warning('Gemini kind=%s unusable generation (%s)', kind, type(error).__name__)
            raise GeminiError('AI_FAILED') from None
    return normalize_meeting(result, state['members'], scene.explicit_dates) if kind == 'meeting_summary' else result
