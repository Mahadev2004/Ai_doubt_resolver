# Hand cursor

Everything a student can click shows the hand cursor. Something switched off shows "not allowed". It is one stylesheet, [styles.css](styles.css), with no script and no other file to read.

## Put it in the website

1. Copy `styles.css` into the website.
2. Import it once, with the global styles:

   ```css
   /* Tailwind 3: with the other imports, at the top */
   @import './hand-cursor/styles.css';

   /* Tailwind 4: in the base layer, so cursor classes still win */
   @import './hand-cursor/styles.css' layer(base);
   ```

It covers links, buttons, menus, checkboxes, radios, file and range inputs, their labels, `summary`, and anything with a clickable `role`.

It cannot see a plain `<div onClick>`: React leaves no mark of it in the page. Make it a `<button>`, which keyboards and screen readers need too, or add `data-clickable`:

```tsx
<div data-clickable onClick={open}>…</div>
```

To find them in the website: `grep -rnE "<(div|span|li|tr|td|img|svg)[^>]*onClick" src`.

## Check it

Point at a button, a dropdown, an answer option and a link: each shows the hand. Point at a disabled button: it does not. `tests/browser/hand-cursor.spec.mjs` in the AI_Tutor repository checks the controls on the testing site's pages.

Not checked in the real website.
