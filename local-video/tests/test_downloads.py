import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from downloads import DownloadFailure, direct_download, public_url, source_address
from media import Paused


class Headers(dict):
    def get_content_type(self):
        return self.get("Content-Type", "video/mp4")


class Response(io.BytesIO):
    def __init__(self, content, status, headers):
        super().__init__(content)
        self.status = status
        self.headers = Headers(headers)

    def geturl(self):
        return "https://example.org/recording.mp4"


class Opener:
    def __init__(self, content):
        self.content = content
        self.requests = []

    def open(self, request, **options):
        headers = {key.lower(): value for key, value in request.header_items()}
        self.requests.append(headers)
        end = len(self.content)
        etag = '"approved-v1"'
        if "range" in headers:
            start = int(headers["range"].removeprefix("bytes=").removesuffix("-"))
            return Response(self.content[start:], 206, {
                "Content-Range": f"bytes {start}-{end - 1}/{end}", "ETag": etag,
            })
        return Response(self.content, 200, {"Content-Length": str(end), "ETag": etag})


class DownloadTests(unittest.TestCase):
    def test_youtube_aliases_share_one_canonical_url(self):
        expected = ("youtube", "https://www.youtube.com/watch?v=ABCDEFG0123")
        self.assertEqual(source_address("https://youtu.be/ABCDEFG0123?t=4"), expected)
        self.assertEqual(source_address("https://www.youtube.com/shorts/ABCDEFG0123?si=x"), expected)
        self.assertEqual(source_address("https://m.youtube.com/watch?v=ABCDEFG0123&list=ignored"), expected)

    def test_private_network_addresses_are_rejected(self):
        with self.assertRaises(DownloadFailure):
            public_url("http://127.0.0.1/video.mp4")

    def test_pause_and_resume_use_the_same_file_and_validator(self):
        content = bytes(range(256)) * 4100
        opener = Opener(content)
        job = {"canonical": "https://example.org/recording.mp4"}
        with TemporaryDirectory() as temporary, patch("downloads.public_url", side_effect=lambda url: url):
            folder = Path(temporary)
            def stop_second_block():
                if (folder / "source.part").stat().st_size:
                    raise Paused()
            with self.assertRaises(Paused):
                direct_download(job, folder, lambda *args: None, stop_second_block, opener)
            partial = (folder / "source.part").stat().st_size
            self.assertGreater(partial, 0)
            path, extension = direct_download(job, folder, lambda *args: None, lambda: None, opener)
            self.assertEqual(path.read_bytes(), content)
            self.assertEqual(extension, ".mp4")
            self.assertEqual(opener.requests[-1]["range"], f"bytes={partial}-")
            self.assertEqual(opener.requests[-1]["if-range"], '"approved-v1"')

    def test_if_range_full_response_replaces_stale_partial_content(self):
        old = b"a" * (1024 * 1024)
        new = b"b" * (1024 * 1024)
        opener = Opener(new)
        with TemporaryDirectory() as temporary, patch("downloads.public_url", side_effect=lambda url: url):
            folder = Path(temporary)
            (folder / "source.part").write_bytes(old[:1024])
            (folder / "response.json").write_text(json.dumps({
                "extension": ".mp4", "validator": '"stale"', "total": len(old),
            }))
            with patch.object(opener, "open", return_value=Response(new, 200, {"Content-Length": str(len(new))})):
                path, _ = direct_download({"canonical": "https://example.org/recording.mp4"}, folder,
                                          lambda *args: None, lambda: None, opener)
            self.assertEqual(path.read_bytes(), new)


if __name__ == "__main__":
    unittest.main()
