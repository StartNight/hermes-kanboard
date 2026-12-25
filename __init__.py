"""Kanboard plugin — interactive Kanboard board & Agent tools for Hermes."""
from __future__ import annotations

from hermes_sdk import Plugin

if __package__:
    from .kanboard_tools import tools as _tools
else:
    from kanboard_tools import tools as _tools

plugin = Plugin()
plugin.include(_tools)

__all__ = ["plugin"]
