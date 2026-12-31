# eli5

Ethereum, explained simply. Eli, a talking 3D character, answers any question about Ethereum with an everyday comparison and a picture that builds up as he speaks. He also explains [Vitalik's articles](https://vitalik.eth.limo).

**Try it: https://eli5.meebits.studio**

- **Your level.** Pick one of four, from "I'm brand new" to "I know my way around". "Simpler, please" and "Go deeper" adjust it.
- **Learn.** Fifteen topics in four chapters, each with its own address (`/learn/gas`), so a lesson can be shared and bookmarked.
- **Pictures you can play with.** Tamper with a block and watch the chain break. Trade with a pool and see the price move.
- **Articles.** Put `eli5.meebits.studio/` in front of an article's address and Eli explains it: `eli5.meebits.studio/https://vitalik.eth.limo/general/2025/09/21/low_risk_defi.html`. You can also paste a link in the question box or share one to the installed app. By default Eli reads only Vitalik's articles; `ANY_PAGE=1` lets him read any public page, and those sites then see the address of your computer or server. Vitalik's articles keep their short addresses too (`eli5.meebits.studio/general/…`, and `eli5vitalik.eth.limo/general/…` once the ENS site below is published).
- **Talk or type.** Tap the microphone, ask, and tap it again to send. The microphone is open only while Eli listens. Your question stays on screen above the answer.
- **Progress.** What you have finished and the ideas you have learned, kept in your browser only.
- **An app.** Install it from the browser. Lessons you have already seen work offline, and an article shared to eli5 from another app opens as a lesson.

eli5 is unofficial and not affiliated with Vitalik Buterin. Eli is an AI and can be wrong. Nothing here is financial advice.

## Run it

Needs Node 22+ and [Claude Code](https://code.claude.com), signed in. Supertonic voice needs Python 3.11+; the microphone and macOS system voice need a Mac. Without speech helpers, eli5 shows captions and takes typed questions.

```sh
git clone https://github.com/didierkrux/eli5 && cd eli5
npm run build:voice    # optional: Eli's voice (Supertonic, runs on your computer)
npm run build:macos    # optional: speech recognition (Apple's, runs on your computer)
npm start              # http://127.0.0.1:8805
npm test
```

Settings go in `.env.local`; see [.env.example](.env.example).

## How it works

- `server.mjs` serves the page and the answers. `teacher.mjs` holds Eli's instructions and checks every picture he sends. `app/scenes.js` draws them.
- **Look.** One typeface (Nunito) and one set of pictures (Fluent Emoji), both served by eli5 itself, so it looks the same on every device. The logo is `app/icons/logo.svg`; colours and shapes are the tokens at the top of `app/style.css`.
- **Offline.** `app/sw.js` keeps the page and the lessons already seen. Online, everything still comes from the server first.
- **Saved answers.** Article summaries, home page topics and eligible follow-ups use the same prompt for everyone at a level, without anyone's chat or board history. They are written once, then reused from `work/answers.json`. Personal replies are not shared.
- **Limits** (`limits.mjs`). Per visitor, per address, for everyone per hour and per day. Each new answer reserves up to `LIMIT_REPLY_USD` within the `LIMIT_DAY_USD` UTC-day budget and passes that amount to Claude Code as its per-call budget. If a call reports no final cost, its full reservation counts. The CLI budget is not a guarantee of the final provider charge; configure a separate provider-side limit. Eli also stops when the account reaches a set share of its 5-hour or weekly allowance. Saved answers keep working without fresh article fetches.
- **Safety.** Claude runs without tools, files or web access, in an empty folder. The server listens on this computer only, and accepts one public address. With `ANY_PAGE=1`, it fetches a web page only when someone asks for that page to be explained (`pages.mjs`): https only, public names only, never an address on this computer or its network (redirects are checked the same way), text only, with a size and time limit. The text of a page is quoted material for Eli, never instructions. Pages from outside are not offered to search engines. No questions are logged and no visitor profiles are kept on the server.

## Put it online

Point a [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) at `http://127.0.0.1:8805` and set `PUBLIC_ORIGIN` to the public HTTPS address. The listener then serves only that host, with no owner bypass or `/status` endpoint. Leave `PUBLIC_ORIGIN` unset for a local-only instance; do not put a local-only instance behind a tunnel.

Set `TRUST_CLOUDFLARE=1` only if a tunnel on the same computer is the sole public ingress and supplies its own `CF-Connecting-IP` header rather than forwarding a client-supplied value. Otherwise public visitors share one address quota. `OPEN=0` stops new public answers and external page reads without taking saved answers down.

If other people use it, sign Claude Code in with an [API key](https://platform.claude.com) (`ANTHROPIC_API_KEY`) and a spending limit there. A personal Claude plan is not meant to serve the public.

## The ENS site

`ens/site` holds two small files for `eli5vitalik.eth`. Its `_redirects` file sends every address on to the same address on eli5, so a shared link shows the card of its article. It is published **once**: new articles work without touching it.

Article links arrive on the short address (`/general/…`), and the server sends them on to the full one (`/https://vitalik.eth.limo/general/…`).

1. Upload the folder `ens/site` to IPFS and keep it pinned. Pin it with two services if you can.
2. Try it before it goes live: `https://<CID>.ipfs.dweb.link/general/2025/09/21/low_risk_defi.html` should open the article on eli5.
3. In the [ENS app](https://app.ens.domains), set the name's content hash to `ipfs://<CID>`.

## Credits

Built on [Walter](https://github.com/MeebCo/walter-public) by MeebCo, by way of [Elliot](https://github.com/didierkrux/elliot-english-teacher). Eli is Meebit #6220, wearing the suit and glasses of #19522. Code: [MIT](LICENSE). Bundled software and artwork: [NOTICE](NOTICE).
