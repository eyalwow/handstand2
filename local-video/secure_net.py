"""Verified HTTPS for model and link downloads.

Python's bundled OpenSSL only trusts roots already copied out of the Windows
certificate store. Windows itself fetches newer roots on demand (for example
"Sectigo Public Server Authentication Root R46" used by
storage.openvinotoolkit.org), so the same URL works in a browser or curl while
urllib fails with CERTIFICATE_VERIFY_FAILED / "self-signed certificate in
certificate chain".

Verification always stays on. The trust source is, in order:
1. ``truststore``: validation by the operating system (Windows CryptoAPI,
   macOS Security framework), which also honours enterprise/antivirus roots
   that an administrator installed in the system store.
2. Python's default store plus the Mozilla bundle from ``certifi``.
``MOVALYT_CA_BUNDLE`` may name an extra PEM file for a TLS-inspecting proxy.
"""
import os
import ssl
from urllib.request import HTTPSHandler, build_opener


def ssl_context():
    try:
        import truststore
        context = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    except ImportError:
        context = ssl.create_default_context()
        try:
            import certifi
            context.load_verify_locations(cafile=certifi.where())
        except ImportError:
            pass
    extra = os.environ.get("MOVALYT_CA_BUNDLE")
    if extra:
        context.load_verify_locations(cafile=extra)
    # Never relax these: a download without verification is refused.
    assert context.verify_mode == ssl.CERT_REQUIRED and context.check_hostname
    return context


def trust_source():
    try:
        import truststore  # noqa: F401
        return "system (truststore)"
    except ImportError:
        return "python+certifi"


def https_handler():
    return HTTPSHandler(context=ssl_context())


def urlopen(url, timeout):
    return build_opener(https_handler()).open(url, timeout=timeout)
