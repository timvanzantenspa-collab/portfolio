import json
import os
import unittest
from unittest.mock import patch
from urllib.error import URLError
from urllib.parse import parse_qs

import app as portfolio_app


class FakeResponse:
    def __init__(self, payload):
        self.payload = json.dumps(payload).encode()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        return False

    def read(self):
        return self.payload


class ContactVerificationTests(unittest.TestCase):
    def setUp(self):
        self.client = portfolio_app.app.test_client()

    def configured_environment(self):
        return {
            'PUBLIC_CONTACT_EMAIL': 'contact@example.test',
            'TURNSTILE_SITE_KEY': 'test-site-key',
            'TURNSTILE_SECRET_KEY': 'test-secret-key',
        }

    def test_public_pages_hide_email_and_render_bilingual_captcha(self):
        address = portfolio_app.load_resume_content()['common']['email']
        with patch.dict(os.environ, self.configured_environment()):
            for path in ('/', '/about'):
                response = self.client.get(path)
                html = response.get_data(as_text=True)
                self.assertEqual(response.status_code, 200)
                self.assertNotIn(address, html)
                self.assertNotIn('"email":', html)
                self.assertIn('data-site-key="test-site-key"', html)
                self.assertIn('id="contactTurnstile"', html)
                self.assertNotIn('contactCanvas', html)
                self.assertNotIn('contactGardenFlowers', html)
                self.assertNotIn('/drawings', html)
                policy = response.headers['Content-Security-Policy']
                directives = {}
                for directive in policy.split(';'):
                    parts = directive.strip().split(maxsplit=1)
                    if parts:
                        directives[parts[0]] = parts[1] if len(parts) == 2 else ''
                for directive in ('script-src', 'frame-src', 'connect-src'):
                    self.assertIn('https://challenges.cloudflare.com', directives[directive])

        dutch = self.client.get('/', headers={'Accept-Language': 'nl'}).get_data(as_text=True)
        self.assertIn('Vul de CAPTCHA hieronder in om mijn e-mailadres te bekijken.', dutch)
        self.assertIn('Toon e-mailadres', dutch)
        self.assertNotIn('teken-dingetje', dutch)

    def test_valid_single_use_turnstile_token_reveals_email_without_caching(self):
        verification = FakeResponse({
            'success': True,
            'hostname': 'localhost',
            'action': 'email_reveal',
        })
        with patch.dict(os.environ, self.configured_environment()):
            with patch.object(portfolio_app, 'urlopen', return_value=verification) as verify:
                response = self.client.post(
                    '/api/contact/email',
                    json={'turnstile_token': 'one-time-token'},
                )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {'email': 'contact@example.test'})
        self.assertEqual(response.headers['Cache-Control'], 'no-store')
        request = verify.call_args.args[0]
        self.assertEqual(request.full_url, portfolio_app.TURNSTILE_VERIFY_URL)
        self.assertEqual(
            parse_qs(request.data.decode()),
            {'response': ['one-time-token'], 'secret': ['test-secret-key']},
        )

    def test_rejects_unsuccessful_wrong_host_and_wrong_action_tokens(self):
        invalid_responses = (
            {'success': False, 'hostname': 'localhost', 'action': 'email_reveal'},
            {'success': True, 'hostname': 'attacker.example', 'action': 'email_reveal'},
            {'success': True, 'hostname': 'localhost', 'action': 'other_action'},
        )
        with patch.dict(os.environ, self.configured_environment()):
            for verification in invalid_responses:
                with self.subTest(verification=verification):
                    with patch.object(
                        portfolio_app,
                        'urlopen',
                        return_value=FakeResponse(verification),
                    ):
                        response = self.client.post(
                            '/api/contact/email',
                            json={'turnstile_token': 'invalid-token'},
                        )
                    self.assertEqual(response.status_code, 400)
                    self.assertEqual(response.json['error'], 'captcha_failed')
                    self.assertNotIn('email', response.json)

    def test_missing_configuration_fails_closed(self):
        with patch.dict(os.environ):
            for key in ('PUBLIC_CONTACT_EMAIL', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'):
                os.environ.pop(key, None)
            with patch.object(portfolio_app, 'urlopen') as verify:
                response = self.client.post(
                    '/api/contact/email',
                    json={'turnstile_token': 'one-time-token'},
                )

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json['error'], 'not_configured')
        self.assertNotIn('email', response.json)
        verify.assert_not_called()

    def test_turnstile_network_failure_returns_service_unavailable(self):
        with patch.dict(os.environ, self.configured_environment()):
            with patch.object(
                portfolio_app,
                'urlopen',
                side_effect=URLError('verification service unavailable'),
            ):
                response = self.client.post(
                    '/api/contact/email',
                    json={'turnstile_token': 'one-time-token'},
                )

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json['error'], 'captcha_unavailable')
        self.assertNotIn('email', response.json)

    def test_honeypot_and_missing_token_are_rejected(self):
        with patch.dict(os.environ, self.configured_environment()):
            with patch.object(portfolio_app, 'urlopen') as verify:
                filled_honeypot = self.client.post(
                    '/api/contact/email',
                    json={'turnstile_token': 'token', 'website': 'bot'},
                )
                missing_token = self.client.post('/api/contact/email', json={})
                oversized_token = self.client.post(
                    '/api/contact/email',
                    json={'turnstile_token': 'x' * 2049},
                )

        self.assertEqual(filled_honeypot.status_code, 400)
        self.assertEqual(filled_honeypot.json['error'], 'invalid_request')
        self.assertEqual(missing_token.status_code, 400)
        self.assertEqual(missing_token.json['error'], 'captcha_required')
        self.assertEqual(oversized_token.status_code, 400)
        self.assertEqual(oversized_token.json['error'], 'captcha_required')
        verify.assert_not_called()

    def test_flower_challenge_and_gallery_routes_are_removed(self):
        self.assertEqual(self.client.post('/api/contact/challenge/start').status_code, 404)
        self.assertEqual(self.client.post('/api/contact/challenge/complete').status_code, 404)
        self.assertEqual(self.client.get('/api/contact/garden').status_code, 404)
        self.assertEqual(self.client.get('/drawings').status_code, 404)


if __name__ == '__main__':
    unittest.main()
