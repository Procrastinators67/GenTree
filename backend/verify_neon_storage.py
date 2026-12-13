"""End-to-end proof that Django media storage works against Neon Object Storage.

Run from the ``backend`` directory:

    python verify_neon_storage.py

It uploads a small object through ``django.core.files.storage.default_storage``,
proves it exists, reads it back byte-for-byte, checks that the generated URL
is a SigV4 presigned URL, and then deletes the object again.
"""
import os
import sys

import django

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django.setup()

from django.core.files.base import ContentFile  # noqa: E402
from django.core.files.storage import default_storage  # noqa: E402

KEY = "neon-verify/selftest.txt"
PAYLOAD = b"GenTree Neon object-storage self test"


def main() -> int:
    storage = default_storage
    print("storage backend :", type(storage).__module__ + "." + type(storage).__name__)
    print("bucket          :", storage.bucket_name)
    print("endpoint        :", storage.endpoint_url)
    print("region          :", storage.region_name)

    if storage.exists(KEY):
        storage.delete(KEY)
        print("cleanup         : removed pre-existing object")

    saved = storage.save(KEY, ContentFile(PAYLOAD))
    print("uploaded        :", saved)

    exists = storage.exists(saved)
    size = storage.size(saved)
    content = storage.open(saved).read()
    print("exists()        :", exists)
    print("size            :", size, "bytes")
    print("content match   :", content == PAYLOAD)

    url = storage.url(saved)
    presigned = "X-Amz-Signature=" in url or "Signature=" in url
    print("url             :", url[:100] + ("..." if len(url) > 100 else ""))
    print("presigned       :", presigned)

    storage.delete(saved)
    deleted = not storage.exists(saved)
    print("deleted         :", deleted)

    ok = exists and size == len(PAYLOAD) and content == PAYLOAD and presigned and deleted
    print()
    print("RESULT          :", "PASS" if ok else "FAIL")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
