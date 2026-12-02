# Tap-to-listen bar on the Remote Falcon viewer page

The listener page has a compact mode, `/?embed=1`, made to sit inside a
Remote Falcon viewer page as an iframe. Remote Falcon renders the viewer
HTML through a parser: `<style>` and `<iframe>` survive, `<script>` does not
run. So everything lives inside the iframe.

**Deploy first.** A server image without this change ignores `?embed=1` and
would squeeze the full player into a 64px frame. Paste the snippets only
after the new image is running.

## 1. Top bar

Paste where the top bar should appear (for example right after the header
section):

```html
<div class="fb-listen-top">
  <iframe src="https://listen.wrightlites.com/?embed=1"
          allow="autoplay; screen-wake-lock"
          title="Listen on your phone"></iframe>
</div>
```

## 2. Bottom bar

Replace the existing `<a href="https://player.pulsemesh.io/..." class="listen-live-button">…</a>`
block, and its `<style>` block, with:

```html
<div class="fb-listen-bottom">
  <iframe src="https://listen.wrightlites.com/?embed=1"
          allow="autoplay; screen-wake-lock"
          title="Listen on your phone"></iframe>
</div>

<style>
  .fb-listen-top {
    max-width: 480px;
    margin: 0.5rem auto;
    padding: 0 0.5rem;
  }
  .fb-listen-top iframe {
    display: block;
    width: 100%;
    height: 64px;
    border: 1.5px solid #7df2cc;
    border-radius: 16px;
    box-shadow: 0 0 10px #7df2cc55;
  }
  .fb-listen-bottom {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 9999;
    background: #0c1128;
    border-top: 1px solid #ffffff14;
    box-shadow: 0 -6px 24px #00000080;
    padding-bottom: env(safe-area-inset-bottom, 0px);
  }
  .fb-listen-bottom iframe {
    display: block;
    width: 100%;
    max-width: 480px;
    height: 64px;
    border: 0;
    margin: 0 auto;
  }
</style>
```

## 3. Footer link

In the footer, change the "Phone Audio" link's `href` from
`https://player.pulsemesh.io/d/MFYZ` to `https://listen.wrightlites.com`.

## Options

- Colors: add `&bg=0c1128&accent=7df2cc&text=fefee4` (hex, no `#`) to the
  iframe `src`, or `&bg=none` for a transparent bar.
- Both bars share one audio stream: tapping either plays once, both show the
  same state, and stop or output changes work from either bar.
- The ↗ button on the idle bar opens the full player in a new tab.

## Check during a live show

1. Tap listen on a phone, let a song change, and confirm the audio keeps
   playing. If it stops at every song change, Remote Falcon is reloading the
   iframe; switch back to a plain link to `https://listen.wrightlites.com`.
2. With AirPods, pick Earbuds and compare against the lights.
