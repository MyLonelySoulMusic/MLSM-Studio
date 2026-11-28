"""Store a module-scoped Hugging Face token in the macOS login Keychain."""
from __future__ import annotations

import ctypes as c
import platform
import re

SERVICE = b"studio.dynamicsound.animation.3d-model"
ACCOUNT = b"huggingface"
MISSING = -25300

def token(action="read", value=None):
    if platform.system() != "Darwin":
        if action == "read":
            return None
        raise RuntimeError("macOS Keychain is unavailable.")
    security = c.CDLL("/System/Library/Frameworks/Security.framework/Security")
    core = c.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    ptr, length, string = c.c_void_p, c.c_uint32, c.c_char_p
    query = [ptr, length, string, length, string]
    security.SecKeychainFindGenericPassword.argtypes = query + [c.POINTER(length), c.POINTER(ptr), c.POINTER(ptr)]
    security.SecKeychainAddGenericPassword.argtypes = query + [length, string, c.POINTER(ptr)]
    security.SecKeychainItemModifyAttributesAndData.argtypes = [ptr, ptr, length, string]
    security.SecKeychainItemFreeContent.argtypes = [ptr, ptr]
    security.SecKeychainItemDelete.argtypes = [ptr]
    core.CFRelease.argtypes = [ptr]
    core.CFRelease.restype = None
    args = (None, len(SERVICE), SERVICE, len(ACCOUNT), ACCOUNT)
    item, password, size = ptr(), ptr(), length()
    status = security.SecKeychainFindGenericPassword(
        *args, c.byref(size) if action == "read" else None,
        c.byref(password) if action == "read" else None, c.byref(item))
    try:
        if status not in (0, MISSING):
            raise RuntimeError(f"Keychain access failed (macOS status {status}).")
        if action == "read":
            return c.string_at(password, size.value).decode("ascii") if status == 0 else None
        if action == "clear":
            status = security.SecKeychainItemDelete(item) if status == 0 else 0
        else:
            if not isinstance(value, str) or not re.fullmatch(r"hf_[A-Za-z0-9]{10,200}", value):
                raise ValueError("Enter a valid Hugging Face read token.")
            data = value.encode("ascii")
            status = (security.SecKeychainItemModifyAttributesAndData(item, None, len(data), data)
                      if status == 0 else security.SecKeychainAddGenericPassword(*args, len(data), data, None))
        if status:
            raise RuntimeError(f"Keychain update failed (macOS status {status}).")
    finally:
        if password:
            security.SecKeychainItemFreeContent(None, password)
        if item:
            core.CFRelease(item)
