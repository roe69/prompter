---
name: never-touch-the-desktop
description: tests must never open windows, take focus or raise prompts on the owner's desktop; headless only
metadata:
  type: feedback
---

Never open a test window, take keyboard focus, or cause a prompt on the owner's desktop. Test headless, with no display and no session bus.

**Why:** the owner works on the same machine; a test window caught their typing and popups interrupted them. They called it unacceptable.

**How to apply:** use the headless start line in the web-ui skill. If something can only be seen on a real display, say it was not checked instead of using theirs. See [[dev-instance-testing]] and [[check-before-pressing-keys]].
