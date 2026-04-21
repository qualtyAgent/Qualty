# Extension icons

Chrome MV3 requires icons at 16, 32, 48, and 128 pixels.

For the MVP all four slots are copies of the frontend's `favicon.png` (96×96).
Chrome downscales on display, so this looks fine for the toolbar but slightly
soft at the 128px Chrome Web Store size. Before publishing, replace each size
with a properly-rendered PNG at its native resolution.
