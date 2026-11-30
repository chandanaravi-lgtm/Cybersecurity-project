"""Target validation and SSRF protection (Part B section B3.2).

Only two kinds of destination are allowed:
1. The explicitly configured built-in sample target (SAMPLE_TARGET_URL), which may be local.
2. Hosts explicitly listed in ALLOWED_TARGET_HOSTS. These must resolve only to public
   addresses: loopback, private, link-local, multicast, reserved and cloud-metadata
   addresses are rejected. Resolution is re-checked before every request.
Redirects are never followed by the adapters.
"""
from __future__ import annotations

import ipaddress
import socket
from dataclasses import dataclass
from urllib.parse import urlsplit

from ..core.config import get_settings

METADATA_ADDRESSES = {ipaddress.ip_address("169.254.169.254"), ipaddress.ip_address("fd00:ec2::254")}


@dataclass
class TargetCheck:
    allowed: bool
    status: str  # connected-ready | invalid_configuration | unsupported_protocol | blocked_by_safety_policy
    message: str
    is_sample_target: bool = False


def _host_port(url: str) -> tuple[str, str, int]:
    parts = urlsplit(url)
    scheme = parts.scheme.lower()
    port = parts.port or (443 if scheme == "https" else 80)
    return scheme, (parts.hostname or "").lower(), port


def is_sample_target(url: str) -> bool:
    settings = get_settings()
    try:
        return _host_port(url.rstrip("/")) == _host_port(settings.sample_target_url.rstrip("/"))
    except ValueError:
        return False


def _ip_blocked(ip: ipaddress._BaseAddress) -> bool:
    return (
        ip in METADATA_ADDRESSES
        or ip.is_loopback
        or ip.is_private
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def validate_target_url(url: str | None, allowed_hosts: list[str] | None = None) -> TargetCheck:
    """allowed_hosts: explicitly approved custom hosts (platform setting); defaults to the env value."""
    if not url:
        return TargetCheck(False, "invalid_configuration", "An endpoint URL is required.")
    try:
        parts = urlsplit(url)
        scheme, host, port = _host_port(url)
    except ValueError:
        return TargetCheck(False, "invalid_configuration", "The endpoint URL is not valid.")
    if scheme not in ("http", "https"):
        return TargetCheck(False, "unsupported_protocol", "Only http and https endpoints are supported.")
    if parts.username or parts.password:
        return TargetCheck(False, "invalid_configuration", "Credentials must not be embedded in the endpoint URL.")
    if not host:
        return TargetCheck(False, "invalid_configuration", "The endpoint URL has no host.")
    if parts.query or parts.fragment:
        return TargetCheck(False, "invalid_configuration", "The endpoint URL must not contain a query string or fragment.")

    if is_sample_target(url):
        return TargetCheck(True, "ok", "Built-in controlled sample target.", is_sample_target=True)

    allowed = [h.lower() for h in (allowed_hosts if allowed_hosts is not None else get_settings().allowed_host_list)]
    if host not in allowed and f"{host}:{port}" not in allowed:
        return TargetCheck(
            False,
            "blocked_by_safety_policy",
            "This destination is not an approved test target. Only the built-in sample target and hosts an administrator has added to ALLOWED_TARGET_HOSTS can be tested.",
        )
    if scheme != "https":
        return TargetCheck(False, "unsupported_protocol", "Custom targets must use https.")
    try:
        infos = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
    except socket.gaierror:
        return TargetCheck(False, "target_unavailable", "The target host name could not be resolved.")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if _ip_blocked(ip):
            return TargetCheck(False, "blocked_by_safety_policy", "The target resolves to a private, loopback, link-local or metadata address, which is not permitted.")
    return TargetCheck(True, "ok", "Approved custom target.")
