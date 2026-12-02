import hashlib
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app as portfolio_app


def find_valid_proof_nonce(challenge_id):
    for nonce in range(portfolio_app.CONTACT_PROOF_OF_WORK_MAX_NONCE + 1):
        digest = hashlib.sha256(f'{challenge_id}:{nonce}'.encode()).digest()
        if int.from_bytes(digest[:2], 'big') >> (16 - portfolio_app.CONTACT_PROOF_OF_WORK_BITS) == 0:
            return str(nonce)
    raise AssertionError('No valid proof-of-work nonce found within the supported range.')


class ContactChallengeTests(unittest.TestCase):
    def setUp(self):
        self.client = portfolio_app.app.test_client()
        self.storage = tempfile.TemporaryDirectory()
        self.addCleanup(self.storage.cleanup)
        self.database_path = Path(self.storage.name) / 'contact-drawings.sqlite3'
        path_patcher = patch.object(
            portfolio_app,
            'CONTACT_DRAWINGS_DB_PATH',
            self.database_path,
        )
        path_patcher.start()
        self.addCleanup(path_patcher.stop)

    def test_public_pages_do_not_expose_email_addresses(self):
        address = portfolio_app.load_resume_content()['common']['email']
        for path in ('/', '/about'):
            response = self.client.get(path)
            self.assertEqual(response.status_code, 200)
            html = response.get_data(as_text=True)
            self.assertNotIn(address, html)
            self.assertNotIn('"email":', html)
            self.assertIn('garden-bot@example.invalid', html)
            self.assertIn('/static/garden-wind.js', html)
            self.assertNotIn('cdnjs.cloudflare.com/ajax/libs/font-awesome', html)
            tools_position = html.index('contact-canvas-tools')
            canvas_position = html.index('id="contactCanvas"')
            palette_position = html.index('id="contactPaletteLabel"')
            self.assertLess(tools_position, palette_position)
            self.assertLess(palette_position, canvas_position)
        dutch_home = portfolio_app.app.test_client().get('/', headers={'Accept-Language': 'nl'})
        dutch_html = dutch_home.get_data(as_text=True)
        self.assertIn('Hé! Dus je wilt mijn e-mailadres?', dutch_html)
        self.assertIn('een klein teken-dingetje van te maken', dutch_html)
        self.assertIn('Toon e-mailadres', dutch_html)
        self.assertNotIn('Het e-mailadres is momenteel niet beschikbaar', dutch_html)
        self.assertNotIn('Eerder geplante bloemen', dutch_html)
        self.assertNotIn('Bekijk de hele tuin', dutch_html)
        self.assertNotIn('Je tekening wordt openbaar getoond', dutch_html)
        self.assertNotIn('id="contactChallengeTitle"', dutch_html)

        english_home = portfolio_app.app.test_client().get('/', headers={'Accept-Language': 'en'})
        english_html = english_home.get_data(as_text=True)
        self.assertIn('Hey! So you want my email address?', english_html)
        self.assertIn("I've decided to add a little drawing thingy", english_html)

    def test_email_requires_time_and_a_multicolor_drawing(self):
        drawing = [
            {'color': 'blue', 'points': [[0.1, 0.1], [0.2, 0.2]]},
            {'color': 'blue', 'points': [[0.3, 0.3], [0.4, 0.4]]},
            {'color': 'coral', 'points': [[0.5, 0.5], [0.6, 0.6]]},
        ]
        with patch.dict(os.environ, {'PUBLIC_CONTACT_EMAIL': 'contact@example.test'}):
            with patch.object(portfolio_app.time, 'time', return_value=1000):
                start = self.client.post('/api/contact/challenge/start', json={})
            self.assertEqual(start.status_code, 200)
            self.assertNotIn('email', start.json)
            challenge_id = start.json['challenge_id']
            self.assertEqual(
                start.json['proof_of_work_bits'],
                portfolio_app.CONTACT_PROOF_OF_WORK_BITS,
            )

            with patch.object(portfolio_app.time, 'time', return_value=1008):
                too_early = self.client.post(
                    '/api/contact/challenge/complete',
                    json={'challenge_id': challenge_id, 'strokes': drawing},
                )
            self.assertEqual(too_early.status_code, 429)
            self.assertNotIn('email', too_early.json)

            single_color = [dict(stroke, color='blue') for stroke in drawing]
            with patch.object(portfolio_app.time, 'time', return_value=1009):
                invalid_drawing = self.client.post(
                    '/api/contact/challenge/complete',
                    json={'challenge_id': challenge_id, 'strokes': single_color},
                )
            self.assertEqual(invalid_drawing.status_code, 400)
            self.assertNotIn('email', invalid_drawing.json)

            unsafe_drawing = [dict(stroke) for stroke in drawing]
            unsafe_drawing[0] = dict(unsafe_drawing[0], color='<script>alert(1)</script>')
            with patch.object(portfolio_app.time, 'time', return_value=1009):
                rejected_markup = self.client.post(
                    '/api/contact/challenge/complete',
                    json={'challenge_id': challenge_id, 'strokes': unsafe_drawing},
                )
            self.assertEqual(rejected_markup.status_code, 400)

            with patch.object(portfolio_app.time, 'time', return_value=1009):
                invalid_proof = self.client.post(
                    '/api/contact/challenge/complete',
                    json={
                        'challenge_id': challenge_id,
                        'proof_nonce': 'invalid',
                        'strokes': drawing,
                    },
                )
            self.assertEqual(invalid_proof.status_code, 400)
            self.assertEqual(invalid_proof.json['error'], 'invalid_proof')

            proof_nonce = find_valid_proof_nonce(challenge_id)
            with patch.object(portfolio_app.time, 'time', return_value=1009):
                complete = self.client.post(
                    '/api/contact/challenge/complete',
                    json={
                        'challenge_id': challenge_id,
                        'proof_nonce': proof_nonce,
                        'strokes': drawing,
                    },
                )
            self.assertEqual(complete.status_code, 200)
            self.assertNotIn('email', complete.json)
            self.assertEqual(
                complete.json['expires_in'],
                portfolio_app.CONTACT_EMAIL_REVEAL_TOKEN_TTL_SECONDS,
            )
            self.assertEqual(complete.headers['Cache-Control'], 'no-store')
            with patch.object(portfolio_app.time, 'time', return_value=1009):
                email_response = self.client.post(
                    '/api/contact/email',
                    json={'reveal_token': complete.json['reveal_token']},
                )
                reused_token = self.client.post(
                    '/api/contact/email',
                    json={'reveal_token': complete.json['reveal_token']},
                )
            self.assertEqual(email_response.status_code, 200)
            self.assertEqual(email_response.json['email'], 'contact@example.test')
            self.assertEqual(email_response.headers['Cache-Control'], 'no-store')
            self.assertEqual(reused_token.status_code, 400)
            self.assertNotIn('email', reused_token.json)
            gallery = self.client.get('/drawings')
            self.assertEqual(gallery.status_code, 200)
            gallery_html = gallery.get_data(as_text=True)
            self.assertIn('<svg', gallery_html)
            self.assertIn('<g data-wind-flower>', gallery_html)
            self.assertIn('/static/garden-wind.js', gallery_html)
            self.assertNotIn('contact@example.test', gallery_html)
            dutch_gallery = self.client.get('/drawings', headers={'Accept-Language': 'nl'})
            self.assertIn('<html lang="nl">', dutch_gallery.get_data(as_text=True))
            self.assertIn('De kleine tuin', dutch_gallery.get_data(as_text=True))

    def test_challenge_is_unavailable_without_configured_contact_email(self):
        with patch.dict(os.environ):
            os.environ.pop('PUBLIC_CONTACT_EMAIL', None)
            response = self.client.post('/api/contact/challenge/start', json={})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json['error'], 'not_configured')
        self.assertNotIn('email', response.json)

    def test_email_reveal_token_expires(self):
        drawing = [
            {'color': 'blue', 'points': [[0.1, 0.1], [0.2, 0.2]]},
            {'color': 'blue', 'points': [[0.3, 0.3], [0.4, 0.4]]},
            {'color': 'coral', 'points': [[0.5, 0.5], [0.6, 0.6]]},
        ]
        with patch.dict(os.environ, {'PUBLIC_CONTACT_EMAIL': 'contact@example.test'}):
            with patch.object(portfolio_app.time, 'time', return_value=1000):
                start = self.client.post('/api/contact/challenge/start', json={})
            challenge_id = start.json['challenge_id']
            with patch.object(portfolio_app.time, 'time', return_value=1009):
                complete = self.client.post(
                    '/api/contact/challenge/complete',
                    json={
                        'challenge_id': challenge_id,
                        'proof_nonce': find_valid_proof_nonce(challenge_id),
                        'strokes': drawing,
                    },
                )
            with patch.object(
                portfolio_app.time,
                'time',
                return_value=1009 + portfolio_app.CONTACT_EMAIL_REVEAL_TOKEN_TTL_SECONDS + 1,
            ):
                response = self.client.post(
                    '/api/contact/email',
                    json={'reveal_token': complete.json['reveal_token']},
                )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json['error'], 'expired')
        self.assertNotIn('email', response.json)

    def test_honeypot_submission_is_rejected(self):
        with patch.dict(os.environ, {'PUBLIC_CONTACT_EMAIL': 'contact@example.test'}):
            response = self.client.post(
                '/api/contact/challenge/start',
                json={'email': 'garden-bot@example.invalid'},
            )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json['error'], 'invalid_request')

    def test_challenge_starts_are_rate_limited(self):
        with patch.dict(os.environ, {'PUBLIC_CONTACT_EMAIL': 'contact@example.test'}):
            with patch.object(portfolio_app.time, 'time', return_value=1000):
                for _ in range(portfolio_app.CONTACT_CHALLENGE_START_LIMIT):
                    response = self.client.post('/api/contact/challenge/start', json={})
                    self.assertEqual(response.status_code, 200)
                blocked = self.client.post('/api/contact/challenge/start', json={})
        self.assertEqual(blocked.status_code, 429)
        self.assertEqual(blocked.json['error'], 'rate_limited')
        self.assertEqual(blocked.headers['Retry-After'], '3600')
        with patch.dict(os.environ, {'PUBLIC_CONTACT_EMAIL': 'contact@example.test'}):
            with patch.object(
                portfolio_app.time,
                'time',
                return_value=1000 + portfolio_app.CONTACT_RATE_LIMIT_WINDOW_SECONDS + 1,
            ):
                after_expiry = self.client.post('/api/contact/challenge/start', json={})
        self.assertEqual(after_expiry.status_code, 200)
        self.assertNotIn(b'127.0.0.1', self.database_path.read_bytes())

    def test_email_reveals_are_rate_limited(self):
        drawing = [
            {'color': 'blue', 'points': [[0.1, 0.1], [0.2, 0.2]]},
            {'color': 'blue', 'points': [[0.3, 0.3], [0.4, 0.4]]},
            {'color': 'coral', 'points': [[0.5, 0.5], [0.6, 0.6]]},
        ]
        with patch.dict(os.environ, {'PUBLIC_CONTACT_EMAIL': 'contact@example.test'}):
            for attempt in range(portfolio_app.CONTACT_EMAIL_REVEAL_LIMIT + 1):
                started_at = 1000 + attempt * 20
                with patch.object(portfolio_app.time, 'time', return_value=started_at):
                    start = self.client.post('/api/contact/challenge/start', json={})
                self.assertEqual(start.status_code, 200)
                challenge_id = start.json['challenge_id']
                proof_nonce = find_valid_proof_nonce(challenge_id)
                with patch.object(portfolio_app.time, 'time', return_value=started_at + 9):
                    response = self.client.post(
                        '/api/contact/challenge/complete',
                        json={
                            'challenge_id': challenge_id,
                            'proof_nonce': proof_nonce,
                            'strokes': drawing,
                        },
                    )
                if attempt < portfolio_app.CONTACT_EMAIL_REVEAL_LIMIT:
                    self.assertEqual(response.status_code, 200)
                    with patch.object(portfolio_app.time, 'time', return_value=started_at + 9):
                        email_response = self.client.post(
                            '/api/contact/email',
                            json={'reveal_token': response.json['reveal_token']},
                        )
                    self.assertEqual(email_response.status_code, 200)
                else:
                    self.assertEqual(response.status_code, 200)
                    with patch.object(portfolio_app.time, 'time', return_value=started_at + 9):
                        email_response = self.client.post(
                            '/api/contact/email',
                            json={'reveal_token': response.json['reveal_token']},
                        )
                    self.assertEqual(email_response.status_code, 429)
                    self.assertEqual(email_response.json['error'], 'rate_limited')
                    self.assertNotIn('email', email_response.json)

    def test_public_gallery_is_available_before_first_submission(self):
        response = self.client.get('/drawings')
        self.assertEqual(response.status_code, 200)
        self.assertIn('No flowers yet', response.get_data(as_text=True))

    def test_modal_garden_returns_at_most_25_tightly_cropped_flowers(self):
        drawing = [
            {'color': 'blue', 'points': [[0.1, 0.1], [0.2, 0.2]]},
            {'color': 'coral', 'points': [[0.3, 0.3], [0.4, 0.4]]},
            {'color': 'blue', 'points': [[0.5, 0.5], [0.6, 0.6]]},
        ]
        portfolio_app.initialize_contact_drawings_store()
        for index in range(portfolio_app.CONTACT_GARDEN_PREVIEW_LIMIT + 1):
            portfolio_app.save_contact_drawing(f'preview-{index}', drawing)

        response = self.client.get('/api/contact/garden')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json['flowers']), 25)
        self.assertNotEqual(response.json['flowers'][0]['view_box'], '0 0 1 1')
        self.assertNotIn('email', response.json)


if __name__ == '__main__':
    unittest.main()
