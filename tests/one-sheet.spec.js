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
    await page.route(/i\.ytimg\.com\/vi\/[^/]+\/sddefault\.jpg/, (route) =>
      route.fulfill({ status: 200, contentType: "image/svg+xml", body: svg(640, 480) }));

    await page.goto(PAGE);
    await page.waitForSelector("[data-tile]");
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

    await expect
      .poll(
        async () =>
          page.$$eval("[data-tile][data-yt] [data-media]", (els) =>
            els.filter((i) => i.naturalWidth > 0 && i.naturalWidth <= 120).length),
        { message: "tiles still showing the 120x90 stub", timeout: 10_000 },
      )
      .toBe(0);

    const used = await page.$$eval("[data-tile][data-yt] [data-media]", (els) =>
      els.map((i) => i.currentSrc.split("/").pop()));
    expect(new Set(used), "every tile should have stepped past maxresdefault").toEqual(
      new Set(["sddefault.jpg"]),
    );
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

test.describe("link previews", () => {
  test("every clip has a page of its own, naming that clip", async ({ request }) => {
    const { found } = await tiles(request);
    for (const tile of found) {
      const res = await request.get(`${PAGE}${tile.slug}/`);
      expect(res.status(), `/1/${tile.slug}/ should be a real page`).toBe(200);
      const html = await res.text();
      const meta = metaOf(html);

      expect(decode(meta["og:title"]), `${tile.slug} og:title`).toBe(tile.caption);
      expect(meta["og:url"], `${tile.slug} og:url`).toBe(`${SITE}/1/${tile.slug}/`);
      expect(meta["twitter:card"], `${tile.slug} card size`).toBe("summary_large_image");
      // The page's own opening line, so there is nothing extra to write per clip.
      expect(meta["og:description"], `${tile.slug} description`).toContain("K-pop");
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
