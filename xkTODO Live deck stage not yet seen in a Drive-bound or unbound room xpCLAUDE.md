# Live deck stage: prove it in the other two modes

- Change: Live view draws a deck's slide on a `.reveal` stage (commits 27d5461, 6036b18; docs in technical-architecture, "Local-fs mode" / Live blocks)
- Proved: local-fs mode only, on a copy of the Instats deck (30 slides, elements within a few pixels of the deck's iframe), and on the deployed build in local gmist
- Not yet seen in the running app:
  - a Drive-bound room (images through the asset token; renewal reloads them)
  - an unbound room
- Check in each: relative image (QR code, logo) loads, no empty first card for a `<style>` block, bullets and heading margins present, footer shown
- Known differences left open: all fragments shown, no slide numbers, a deck's `css:` files not loaded
- Delete this file once both modes are seen; name them in the commit that closes it
