/*
 * /1 — the one sheet.
 *
 * It reuses /led's gallery wholesale, so the masonry and lightbox specs next
 * door already cover the machinery. What is asserted here is what is specific
 * to this page and what would break quietly:
 *
 *   - the homepage still points at it (a one sheet nobody can find is nothing);
 *   - the short URLs still land on it;
 *   - every internal link on the page goes somewhere that exists;
 *   - no tile is left on YouTube's grey "nothing at this size" stub, which is
 *     the bug this page surfaced — see the poster-chain block below;
 *   - every clip has a /1/<id>/ page whose preview is that clip, at a size a
 *     crawler will actually render.
 */

const { test, expect } = require("@playwright/test");
const { stubYouTube } = require("./helpers/youtube");

const SITE = "https://johnnymarnell.github.io";
const PAGE = "/1/";

/*
 * Attribute values as text. The page escapes them (Liquid's `escape` filter
 * wrote data-caption) and so does the share-page step, so the two are only
 * comparable decoded — and comparing them raw is what caught the step
 * double-escaping an apostrophe into "Andre&amp;#39;s".
 */
const decode = (s) =>
  String(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/** Every tile on the built page, as the server emitted it — no browser. */
async function tiles(request) {
  const res = await request.get(PAGE);
  expect(res.status(), "/1/ should be a real page").toBe(200);
  const html = await res.text();
  const found = [...html.matchAll(/<a class="tile"[^>]*>/g)].map((m) => ({
    slug: m[0].match(/data-slug="([^"]*)"/)?.[1],
    kind: m[0].match(/data-kind="([^"]*)"/)?.[1],
    caption: decode(m[0].match(/data-caption="([^"]*)"/)?.[1]),
    youtube: m[0].match(/data-yt="([^"]*)"/)?.[1] ?? "",
  }));
  expect(found.length, "the reel should have tiles").toBeGreaterThan(20);
  for (const t of found) expect(t.slug, "every tile needs a slug").toBeTruthy();
  return { html, found };
}

const metaOf = (html) => {
  const meta = {};
  for (const m of html.matchAll(
    /<meta\s+(?:property|name)="((?:og|twitter):[^"]+)"\s+content="([^"]*)"\s*\/?>/g,
  )) {
    meta[m[1]] = m[2];
  }
  return meta;
};

test.describe("finding it", () => {
  test("the homepage links to the one sheet", async ({ request }) => {
    // The whole brief was "mentioned and linked in the root page". A page only
    // reachable by knowing the URL is not linked.
    const html = await (await request.get("/")).text();
    expect(html, "README.md should link /1").toMatch(/href="\/1"|href="\/1\/"/);
    expect(html.toLowerCase(), "and say what it is").toContain("one sheet");
  });

  test("the spelled-out URLs all land on /1/", async ({ request }) => {
    // Asserted as served HTML rather than followed: jekyll-redirect-from writes
    // an absolute production URL, and a test that follows it would leave the
    // build under test and hit the live site.
    for (const path of ["/one-sheet/", "/onesheet/", "/one/", "/1.html"]) {
      const res = await request.get(path);
      expect(res.status(), `${path} should exist`).toBe(200);
      expect(await res.text(), `${path} should redirect to /1/`).toContain(`${SITE}/1/`);
    }
  });

  test("every internal link on the page goes somewhere", async ({ request }) => {
    /*
     * A one sheet is mostly links, and a typo in one of ours is invisible until
     * somebody taps it. Only our own paths are fetched — the external ones are
     * someone else's uptime, and the suite deliberately never depends on
     * reaching youtube.com (see CLAUDE.md).
     */
    const { html } = await tiles(request);
    const body = html.split('id="main_content"')[1] ?? html;
    const internal = [...new Set(
      [...body.matchAll(/href="(\/[^"#?]*)"/g)].map((m) => m[1]),
    )];
    expect(internal.length, "the page should link into the site").toBeGreaterThan(4);

    const broken = [];
    for (const href of internal) {
      const res = await request.get(href);
      if (res.status() !== 200) broken.push(`${href} -> ${res.status()}`);
    }
    expect(broken, "internal links that 404").toEqual([]);
  });
});

test.describe("the reel", () => {
  test.beforeEach(async ({ page }) => {
    await stubYouTube(page);
    await page.goto(PAGE);
    await page.waitForSelector("[data-tile]");
  });

  test("it is the real masonry, with every tile resolved", async ({ page }) => {
    expect(await page.locator(".gallery__col").count(), "gallery.js should build columns")
      .toBeGreaterThan(1);
    expect(await page.locator("[data-gallery]").getAttribute("data-masonry")).toBe("js");

    // Same two traps as /led: a clip missing from _data/media.yml silently
    // renders landscape, and `protrait=true` silently renders landscape.
    expect(
      await page.$$eval("[data-orientation-unresolved]", (e) => e.map((x) => x.dataset.orientationUnresolved)),
      "run `just media` — these ids are not in _data/media.yml",
    ).toEqual([]);
    expect(
      await page.$$eval("[data-unknown-params]", (e) => e.map((x) => x.dataset.unknownParams)),
      "misspelled include parameters",
    ).toEqual([]);

    // Both orientations, or the masonry has nothing to pack around.
    expect(await page.locator('[data-tile][data-orientation="portrait"]').count()).toBeGreaterThan(0);
    expect(await page.locator('[data-tile][data-orientation="landscape"]').count()).toBeGreaterThan(0);
  });

  test("the reel is denser than /led, and still fits a phone", async ({ page }, testInfo) => {
    const cols = await page.locator(".gallery__col").count();
    await page.goto("/led/");
    await page.waitForSelector(".gallery__col");
    const ledCols = await page.locator(".gallery__col").count();
    expect(cols, `/1 gave ${cols} columns, /led gave ${ledCols}`).toBeGreaterThanOrEqual(ledCols);

    if (testInfo.project.name === "mobile") {
      const [scroll, client] = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
      ]);
      expect(scroll, "nothing should scroll sideways on a phone").toBeLessThanOrEqual(client + 1);
    }
  });
});

test.describe("tiles", () => {
  /*
   * The caption regression, which a person caught and this suite did not.
   * The tiles go down to 170x95 on a phone and the captions started life as
   * the full share-page titles — sentences — so 15 of 41 were clipped
   * mid-word on desktop and 33 of 41 on a phone, covering up to 54% of the
   * picture. Both galleries, both viewports, every tile: a label that does not
   * fit is not a label.
   */
  for (const gallery of ["/1/", "/led/"]) {
    test(`${gallery} captions fit the tile they are on`, async ({ page }) => {
      await stubYouTube(page);
      await page.goto(gallery);
      await page.waitForSelector(".gallery__col");

      const bad = await page.evaluate(() =>
        [...document.querySelectorAll(".tile__caption")].flatMap((c) => {
          const tile = c.closest("[data-tile]");
          const cb = c.getBoundingClientRect();
          const tb = tile.getBoundingClientRect();
          const why = [];
          if (c.scrollHeight > c.clientHeight + 1) why.push("clipped mid-text");
          if (c.scrollWidth > c.clientWidth + 1) why.push("runs off sideways");
          if (cb.height > tb.height * 0.5) why.push(`covers ${Math.round((cb.height / tb.height) * 100)}%`);
          if (cb.width > tb.width + 1) why.push("wider than its tile");
          return why.length ? [`${tile.dataset.slug}: ${why.join(", ")}`] : [];
        }),
      );
      expect(bad, "captions that do not fit").toEqual([]);
    });
  }

  test("every tile is the shape of what is inside it", async ({ page }) => {
    /*
     * The tiles used to be 16:9, or 1.5x that if the clip was vertical. Only
     * 17 of these 41 are actually 16:9 and 10 are 9:16; the rest are 4:3, 1:1,
     * 2436x1440. Since a YouTube poster is a 16:9 composite with the real
     * frame centred in it, a tile cut to the content's own ratio crops to that
     * frame exactly — which is the whole reason `just media` now records real
     * dimensions instead of one bit of orientation.
     */
    await stubYouTube(page);
    await page.goto(PAGE);
    await page.waitForSelector(".gallery__col");

    const off = await page.evaluate(() => {
      const cs = getComputedStyle(document.querySelector("[data-gallery]"));
      const lo = parseFloat(cs.getPropertyValue("--tile-min-ratio"));
      const hi = parseFloat(cs.getPropertyValue("--tile-max-ratio"));
      return [...document.querySelectorAll("[data-tile]")].flatMap((t) => {
        const want = Math.min(Math.max(Number(t.dataset.ratio), lo), hi);
        const box = t.getBoundingClientRect();
        const got = box.width / box.height;
        const err = Math.abs(got - want) / want;
        return err > 0.02 ? [`${t.dataset.slug}: wanted ${want.toFixed(3)}, got ${got.toFixed(3)}`] : [];
      });
    });
    expect(off, "tiles whose box does not match their content").toEqual([]);

    // And the ratios are real, not two guesses repeated.
    const ratios = await page.$$eval("[data-tile]", (els) => [...new Set(els.map((e) => e.dataset.ratio))]);
    expect(ratios.length, `only ${ratios.length} distinct shapes — are real dimensions being used?`)
      .toBeGreaterThan(8);
  });

  test("the spotlights are a few, not a decoration on everything", async ({ page }) => {
    await stubYouTube(page);
    await page.goto(PAGE);
    await page.waitForSelector("[data-tile]");
    const all = await page.locator("[data-tile]").count();
    const lit = await page.locator("[data-tile][data-spotlight]").count();
    expect(lit).toBeGreaterThan(0);
    expect(lit, `${lit} of ${all} tiles are spotlit`).toBeLessThan(all / 4);
  });
});

test.describe("opening the viewer", () => {
  test("a hover preview plays, and never resizes the tile", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name === "mobile", "mouse only — a touch screen reports hover for a tap");
    /*
     * The flicker loop this guards: a tile that grows under the cursor pushes
     * its own edge past the pointer, which fires mouseleave, which shrinks it,
     * which fires mouseenter. Nothing about a hover may change geometry.
     */
    await stubYouTube(page);
    await page.goto(PAGE);
    await page.waitForSelector(".gallery__col");

    const tile = page.locator("[data-tile][data-yt]").first();
    await tile.scrollIntoViewIfNeeded(); // hovering scrolls, which moves the box
    const size = async () => {
      const b = await tile.boundingBox();
      return { w: Math.round(b.width), h: Math.round(b.height), x: Math.round(b.x) };
    };
    const before = await size();
    await tile.hover();
    await expect(tile.locator(".tile__preview")).toHaveCount(1, { timeout: 4000 });
    expect(await size(), "hover must not resize or shift the tile").toEqual(before);

    await page.mouse.move(2, 2);
    await expect(page.locator(".tile__preview")).toHaveCount(0, { timeout: 4000 });
  });

  test("a link in the prose opens the clip without losing your place", async ({ page }) => {
    await stubYouTube(page);
    await page.goto(PAGE);
    await page.waitForSelector(".gallery__col");

    const link = page.locator('.sheet-links a[href*="watch?v=wihCkwniqwU"]').first();
    await link.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => window.scrollY);
    expect(before, "the link should be well down the page").toBeGreaterThan(200);

    await link.click();
    await expect(page.locator("[data-lightbox]")).toBeVisible();
    const i = await page.locator("[data-tile][data-yt='wihCkwniqwU']").getAttribute("data-order");
    await expect(page.locator("[data-slide]")).toHaveAttribute("data-index", i);

    await page.keyboard.press("Escape");
    await expect(page.locator("[data-lightbox]")).toBeHidden();
    const after = await page.evaluate(() => window.scrollY);
    expect(Math.abs(after - before), `scroll moved ${before} -> ${after}`).toBeLessThan(4);
  });

  test("a card at the top opens its clip", async ({ page }) => {
    await stubYouTube(page);
    await page.goto(PAGE);
    await page.waitForSelector(".gallery__col");
    await page.locator('.sheet-stats a[href*="Kg0VKvDbvkU"]').click();
    await expect(page.locator("[data-lightbox]")).toBeVisible();
    const i = await page.locator("[data-tile][data-yt='Kg0VKvDbvkU']").getAttribute("data-order");
    await expect(page.locator("[data-slide]")).toHaveAttribute("data-index", i);
  });

  test("a link to something not in the set is left alone", async ({ page }) => {
    // The delegation must not swallow every YouTube link on the page.
    await stubYouTube(page);
    await page.goto(PAGE);
    await page.waitForSelector("[data-tile]");
    const stray = await page.evaluate(() => {
      const ids = new Set([...document.querySelectorAll("[data-tile][data-yt]")].map((t) => t.dataset.yt));
      return [...document.querySelectorAll('.sheet-links a[href*="youtu"]')]
        .map((a) => a.getAttribute("href"))
        .filter((h) => {
          const id = /(?:v=|youtu\.be\/|shorts\/)([A-Za-z0-9_-]{11})/.exec(h)?.[1];
          return id && !ids.has(id);
        });
    });
    expect(stray.length, "the page should link clips that are not tiles too").toBeGreaterThan(0);
  });
});

test.describe("poster chain", () => {
  /*
   * The regression this page found. i.ytimg.com answers a size it does not
   * have with 404 *and a body*: a 120x90 grey stub that is a perfectly valid
   * image, which the browser decodes and paints without firing `error`. Six of
   * the twenty-six clips here have no maxresdefault, and every one of them
   * rendered as a grey box blown up to full tile width, because the fallback
   * chain was driven by `error` alone.
   *
   * Served here rather than fetched: the suite never reaches youtube.com, and
   * an SVG with intrinsic dimensions gives naturalWidth exactly as a JPEG
   * would, with no binary fixture to carry around.
   */
  const svg = (w, h) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#777"/></svg>`;

  test("a stub-sized poster steps down to the next size", async ({ page }) => {
    await stubYouTube(page);
    // Registered after the stub, so it wins: Playwright matches routes in
    // reverse order of registration.
    await page.route(/i\.ytimg\.com\/vi\/[^/]+\/maxresdefault\.jpg/, (route) =>
      route.fulfill({ status: 404, contentType: "image/svg+xml", body: svg(120, 90) }));
    // Every size below it, so a tile that takes two steps (an `error` and a
    // `load` can both fire for the same 404) still lands somewhere real
    // instead of on stubYouTube's 1x1 catch-all, which would read as the bug.
    await page.route(/i\.ytimg\.com\/vi\/[^/]+\/(?:sddefault|hqdefault|mqdefault)\.jpg/, (route) =>
      route.fulfill({ status: 200, contentType: "image/svg+xml", body: svg(640, 480) }));

    await page.goto(PAGE);
    await page.waitForSelector("[data-tile]");
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

    await expect
      .poll(
        async () =>
          page.$$eval("[data-tile][data-yt] [data-media]", (els) =>
            // `complete` matters: a lazy image still in flight already reports
            // the stub's naturalWidth, and counting those made this fail on
            // the phone project for five tiles that were simply mid-load.
            els.filter((i) => i.complete && i.naturalWidth > 0 && i.naturalWidth <= 120).length),
        { message: "tiles still showing the 120x90 stub", timeout: 10_000 },
      )
      .toBe(0);

    const stuck = await page.$$eval("[data-tile][data-yt] [data-media]", (els) =>
      els.filter((i) => i.complete && /maxresdefault\.jpg$/.test(i.currentSrc)).map((i) => i.currentSrc));
    expect(stuck, "tiles still pointing at the size that 404'd").toEqual([]);
  });

  test("the viewer's thumbnail rail never shows the stub either", async ({ page }) => {
    /*
     * The rail used to copy each tile's src when the viewer was built — the
     * maxresdefault the tile starts on — so the six clips without one showed
     * the grey stub in the rail even after their tiles had stepped down.
     */
    await stubYouTube(page);
    await page.route(/i\.ytimg\.com\/vi\/[^/]+\/maxresdefault\.jpg/, (route) =>
      route.fulfill({ status: 404, contentType: "image/svg+xml", body: svg(120, 90) }));
    await page.route(/i\.ytimg\.com\/vi\/[^/]+\/(?:sddefault|hqdefault|mqdefault)\.jpg/, (route) =>
      route.fulfill({ status: 200, contentType: "image/svg+xml", body: svg(320, 180) }));

    await page.goto(PAGE);
    const thumbs = page.locator("[data-thumb] img");
    await expect(thumbs.first()).toBeAttached();
    const srcs = await thumbs.evaluateAll((els) => els.map((i) => i.getAttribute("src")));
    const ytSrcs = srcs.filter((s) => /i\.ytimg\.com/.test(s));
    expect(ytSrcs.length, "the reel has YouTube clips").toBeGreaterThan(0);
    expect(ytSrcs.filter((s) => !/mqdefault\.jpg$/.test(s)), "rail thumbs not on mqdefault").toEqual([]);
  });

  test("the chain the markup emits skips hq720", async ({ request }) => {
    /*
     * Probed across all 33 ids the site uses: hq720 was present in exactly zero
     * of the cases where maxresdefault was missing, so it is a wasted request
     * on precisely the tiles already paying for one. If it ever comes back,
     * that measurement should come back with it.
     */
    const { html } = await tiles(request);
    const chains = [...html.matchAll(/data-poster-fallback="([^"]*)"/g)].map((m) => m[1]);
    expect(chains.length).toBeGreaterThan(20);
    for (const chain of chains) {
      expect(chain, "hq720 buys nothing maxresdefault does not").not.toContain("hq720");
      expect(chain).toContain("sddefault.jpg");
      expect(chain).toContain("mqdefault.jpg");
    }
  });
});

test.describe("sound", () => {
  /*
   * "Is there any way to not have to keep clicking the unmute button."
   *
   * Two things in our control, and one that is not. Not in our control: on
   * iOS, and in Safari without a per-site Auto-Play allowance, an embed is
   * refused sound until the visitor taps the player, and no parameter changes
   * that — the iframe already carries `allow="autoplay"`, which is the only
   * lever a page has. What *was* ours, and is what these pin:
   */

  test("a slow video keeps its sound — only a refused one gets muted", async ({ page }) => {
    /*
     * The watchdog mutes 1.2s in, on the theory that a video which has not
     * started was refused sound. Refused and merely slow look identical from
     * the outside, and most embeds on a real connection take longer than
     * 1.2s — so this muted nearly everything and put the sound button back up
     * every time. The player can tell them apart: BUFFERING means it accepted
     * and is loading; UNSTARTED or CUED after an explicit play means it said
     * no. `slow-start` is the accepted-but-slow case.
     */
    await stubYouTube(page, { mode: "slow-start" });
    await page.goto(PAGE);
    await page.waitForSelector("[data-tile]");
    await page.locator("[data-tile][data-yt]").first().click();

    await page.waitForTimeout(1800); // past the retry, before it reaches PLAYING
    expect(
      await page.evaluate(() => window.__yt.calls.filter((c) => c.fn === "mute").length),
      "a buffering video must not be muted",
    ).toBe(0);

    await expect(page.locator("[data-slide]")).toHaveAttribute("data-state", "playing", { timeout: 6000 });
    await expect(page.locator('[data-action="unmute"]'), "sound button should never have appeared").toBeHidden();
    expect(await page.evaluate(() => window.__yt.players.at(-1).muted)).toBe(false);
  });

  test("a refused video is still muted, so it plays at all", async ({ page }) => {
    // The other half: the fallback has to survive, or a browser that really
    // does refuse leaves a dead player and a spinner.
    await stubYouTube(page, { mode: "autoplay-blocked" });
    await page.goto(PAGE);
    await page.waitForSelector("[data-tile]");
    await page.locator("[data-tile][data-yt]").first().click();

    await expect(page.locator("[data-slide]")).toHaveAttribute("data-state", "playing", { timeout: 9000 });
    expect(await page.evaluate(() => window.__yt.players.at(-1).muted), "muted to get going").toBe(true);
    await expect(page.locator('[data-action="unmute"]'), "and the sound offered back").toBeVisible();
  });

  test("turning the sound on is remembered for the rest of the tab", async ({ page }) => {
    /*
     * It used to be remembered only as "this browser refused", cleared by the
     * unmute — and that flag lived in sessionStorage while the unmute did not,
     * so the next page load in the same tab started muted again. Every deep
     * link, every reload, another click. Now the unlock is what persists.
     */
    await stubYouTube(page, { mode: "autoplay-blocked" });
    await page.goto(PAGE);
    await page.waitForSelector("[data-tile]");
    await page.locator("[data-tile][data-yt]").first().click();
    await expect(page.locator('[data-action="unmute"]')).toBeVisible();
    await page.locator('[data-action="unmute"]').click();

    expect(await page.evaluate(() => sessionStorage.getItem("led-gallery:sound-unlocked")))
      .toBe("1");

    /*
     * Visit the gallery again, rather than reload(): opening a clip puts its
     * own URL in the address bar, so a reload lands on the share page, which
     * opens the viewer on arrival by design and leaves nothing to click.
     */
    await page.goto(PAGE);
    // And wait for the masonry to have packed, not merely for a tile to
    // exist — every tile moves when the columns are built, so clicking too
    // early retries against a target that keeps shifting.
    await page.waitForSelector(".gallery__col");
    await expect(page.locator("[data-gallery]")).toHaveAttribute("data-masonry", "js");
    await page.locator("[data-tile][data-yt]").first().click();
    await page.waitForTimeout(300);
    expect(
      await page.evaluate(() => window.__yt.calls.find((c) => c.fn === "construct")?.muted),
      "the player should still be built with sound on after a reload",
    ).toBe(false);
  });
});

test.describe("link previews", () => {
  test("every clip has a page of its own, naming that clip", async ({ request }) => {
    const { found, html } = await tiles(request);
    const lede = decode(
      (html.match(/<p>([\s\S]*?)<\/p>/)?.[1] ?? "").replace(/<[^>]+>/g, ""),
    ).replace(/\s+/g, " ").trim();
    expect(lede.length, "the page should open with a paragraph").toBeGreaterThan(40);
    for (const tile of found) {
      const res = await request.get(`${PAGE}${tile.slug}/`);
      expect(res.status(), `/1/${tile.slug}/ should be a real page`).toBe(200);
      const html = await res.text();
      const meta = metaOf(html);

      expect(decode(meta["og:title"]), `${tile.slug} og:title`).toBe(tile.caption);
      expect(meta["og:url"], `${tile.slug} og:url`).toBe(`${SITE}/1/${tile.slug}/`);
      expect(meta["twitter:card"], `${tile.slug} card size`).toBe("summary_large_image");
      // The page's own opening line, whatever it currently says — hard-coding a
      // word of the copy just breaks the suite the next time the copy changes.
      expect(meta["og:description"], `${tile.slug} description`).toBe(lede);
      expect(html, `${tile.slug} should still be the whole page`).toContain("data-tile");
      expect(html, `${tile.slug} should not be a redirect stub`).not.toMatch(/http-equiv="refresh"/i);
    }
  });

  test("a preview image is a real poster, not the grey stub", async ({ request }) => {
    /*
     * The build step walks the same chain the tiles do, against the real
     * i.ytimg.com — so this is where "the six clips with no maxresdefault get a
     * usable preview" is actually proven. 120x90 is the stub; anything that
     * small in an og:image means the chain stopped on it again.
     */
    const { found } = await tiles(request);
    for (const tile of found) {
      const meta = metaOf(await (await request.get(`${PAGE}${tile.slug}/`)).text());
      expect(meta["og:image"], `${tile.slug} og:image`).toMatch(
        new RegExp(`^https://i\\.ytimg\\.com/vi/${tile.youtube}/`),
      );
      expect(
        Number(meta["og:image:width"]),
        `${tile.slug} preview is ${meta["og:image:width"]}px — the stub is 120`,
      ).toBeGreaterThanOrEqual(480);
    }
  });

  test("nothing on any built page is escaped twice", async ({ request }) => {
    /*
     * The invariant, asserted from the far end rather than by trusting the
     * decoder. Every value the share-page step emits was read back out of
     * already-escaped HTML — Liquid's `escape` wrote data-caption,
     * jekyll-seo-tag wrote the og: tags, kramdown wrote the prose — and is
     * written out escaped again. Read without decoding, that is an "&amp;"
     * where an "&" belongs, and it is *visible in the preview*: the clip
     * captioned "Andre's" previewed as "Andre&#39;s".
     *
     * This walks every share page of both galleries, so it fails for any
     * sequence the decoder misses, not only the apostrophe that happened to
     * expose it. The two live fixtures are checked by name below.
     */
    const pages = ["/", PAGE, "/led/"];
    for (const gallery of [PAGE, "/led/"]) {
      const html = await (await request.get(gallery)).text();
      for (const m of html.matchAll(/<a class="tile"[^>]*data-slug="([^"]*)"/g)) {
        pages.push(`${gallery}${m[1]}/`);
      }
    }
    expect(pages.length, "both galleries should contribute pages").toBeGreaterThan(50);

    const doubled = [];
    for (const path of pages) {
      const head = (await (await request.get(path)).text()).split("</head>")[0];
      for (const m of head.matchAll(/(?:<title>|content=")([^"<]*&amp;(?:amp|lt|gt|quot|#)[^"<]*)/g)) {
        doubled.push(`${path}: ${m[1]}`);
      }
    }
    expect(doubled, "values escaped twice on the way into the preview").toEqual([]);
  });

  test("a caption with an apostrophe or an ampersand survives intact", async ({ request }) => {
    // The two live fixtures for the rule above — real captions on the page,
    // not a contrived one, so they cannot be deleted without noticing.
    const cases = [
      ["3pULqbAXkP8", "Andre's"],
      ["28EzpI6u6YQ", "Johnny Marnell & Rob Marnell"],
    ];
    for (const [slug, want] of cases) {
      const html = await (await request.get(`${PAGE}${slug}/`)).text();
      const meta = metaOf(html);
      expect(decode(meta["og:title"]), `${slug} og:title`).toContain(want);
      expect(decode(html.match(/<title>([^<]*)<\/title>/)?.[1] ?? ""), `${slug} <title>`).toContain(want);
      // JSON-LD is not an HTML context: an entity there is literal text, so
      // this is the one consumer that genuinely needs the decode.
      const ld = JSON.parse(html.match(/application\/ld\+json">([\s\S]*?)<\/script>/)?.[1] ?? "{}");
      expect(ld.headline, `${slug} JSON-LD headline`).toContain(want);
    }
  });

  test("the index previews too, and says share pages exist", async ({ request }) => {
    const html = await (await request.get(PAGE)).text();
    const meta = metaOf(html);
    expect(meta["og:title"]).toBe("One Sheet");
    expect(meta["og:url"]).toBe(`${SITE}/1/`);
    expect(meta["og:image"]).toBeTruthy();
    expect(meta["twitter:card"]).toBe("summary_large_image");
    // What tells gallery.js to write /1/<slug>/ rather than ?m=.
    expect(html).toContain('name="gallery-base" content="/1/"');
    expect(html, "the step should have replaced jekyll-seo-tag's block")
      .not.toContain("Begin Jekyll SEO tag");
  });
});

test.describe("deep links", () => {
  test("a shared clip URL opens that clip", async ({ page, request }) => {
    const { found } = await tiles(request);
    const target = found[5];

    await stubYouTube(page);
    await page.goto(`${PAGE}${target.slug}/`);

    await expect(page.locator("[data-lightbox]")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("[data-slide]")).toHaveAttribute("data-index", "5");
    // Arriving on a share page rewrites that entry to the bare gallery and
    // pushes the item on top, so Back means "close the viewer" here too.
    await page.goBack();
    await expect(page.locator("[data-lightbox]")).toBeHidden();
    expect(new URL(page.url()).pathname).toBe(PAGE);
  });
});
