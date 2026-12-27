/** Review puts this text before the theme that it sends to a page. */
export const setThemePrefix = "as-page-set-theme:";

/** The theme that Review gives to a page. "auto" is the theme of the device. */
export type PageTheme = "auto" | "dark" | "light";

/**
 * Run inside the artifact's srcdoc sandbox, before the code of the page. A page
 * reads its theme from `prefers-color-scheme`, which the browser answers with
 * the theme of the device. No sandboxed frame can receive another answer from
 * the document around it. This script changes the answer when the person chose
 * the other theme in Review:
 *
 * - The style sheets: it exchanges `light` and `dark` in each media condition,
 *   and `color-scheme: light dark` becomes the chosen scheme.
 * - `matchMedia` gives the chosen theme, and sends `change` after a new choice.
 *
 * With "auto" or the theme of the device, the page stays as its author wrote
 * it. A page with one theme has nothing to exchange, so it does not change.
 *
 * This function is serialized into an inline script and must be self-contained.
 */
export function installPageTheme(first: string, setPrefix: string): void {
  const browserMedia = window.matchMedia.bind(window);
  const darkDevice = browserMedia("(prefers-color-scheme: dark)");
  let chosen = first;
  const isExchanged = (): boolean =>
    chosen !== "auto" && chosen !== (darkDevice.matches ? "dark" : "light");

  const themeQuery = /prefers-color-scheme/iu;
  const mediaFor = (text: string): string => isExchanged()
    ? text.replaceAll(
      /(prefers-color-scheme\s*:\s*)(light|dark)/giu,
      (_, feature: string, value: string) => `${feature}${value.toLowerCase() === "dark" ? "light" : "dark"}`,
    )
    : text;
  const bothSchemes = /^(?=.*\blight\b).*\bdark\b/iu;
  const schemeFor = (text: string): string => isExchanged() ? chosen : text;

  // The text of the author for each changed place. The page can write a new
  // text there, which then is the text of the author.
  type Place = CSSStyleDeclaration | Element | MediaList;
  const changes = new WeakMap<Place, {readonly applied: string; readonly original: string}>();
  const change = (
    place: Place,
    read: () => string,
    write: (text: string) => void,
    applies: RegExp,
    convert: (text: string) => string,
  ): void => {
    const current = read();
    const before = changes.get(place);
    const original = before?.applied === current ? before.original : current;
    if (!applies.test(original)) return;
    const next = convert(original);
    if (next !== current) write(next);
    changes.set(place, {applied: read(), original});
  };
  const changeMedia = (media: MediaList): void => change(
    media,
    () => media.mediaText,
    (text) => {
      media.mediaText = text;
    },
    themeQuery,
    mediaFor,
  );
  const changeScheme = (style: CSSStyleDeclaration): void => change(
    style,
    () => style.getPropertyValue("color-scheme"),
    (text) => style.setProperty("color-scheme", text, style.getPropertyPriority("color-scheme")),
    bothSchemes,
    schemeFor,
  );
  const changeAttribute = (
    element: Element,
    name: string,
    applies: RegExp,
    convert: (text: string) => string,
  ): void => change(
    element,
    () => element.getAttribute(name) ?? "",
    (text) => element.setAttribute(name, text),
    applies,
    convert,
  );

  const changeRule = (rule: CSSRule): void => {
    if (rule instanceof CSSMediaRule) changeMedia(rule.media);
    if (rule instanceof CSSImportRule) {
      changeMedia(rule.media);
      changeSheet(rule.styleSheet);
    }
    if (rule instanceof CSSStyleRule) changeScheme(rule.style);
    if (rule instanceof CSSStyleRule || rule instanceof CSSGroupingRule) {
      for (const inner of rule.cssRules) changeRule(inner);
    }
  };
  const changeSheet = (sheet: CSSStyleSheet | null): void => {
    if (sheet === null) return;
    try {
      for (const rule of sheet.cssRules) changeRule(rule);
    } catch {
      // The browser does not let a page read the style sheet of another host.
    }
  };
  const themedElements = 'style, link, source[media], meta[name="color-scheme" i]';
  const changeElement = (element: Element): void => {
    if (element instanceof HTMLMetaElement) {
      changeAttribute(element, "content", bothSchemes, schemeFor);
      return;
    }
    changeAttribute(element, "media", themeQuery, mediaFor);
    if (element instanceof HTMLStyleElement || element instanceof HTMLLinkElement) {
      changeSheet(element.sheet);
    }
  };
  const changeAll = (): void => {
    changeScheme(document.documentElement.style);
    for (const element of document.querySelectorAll(themedElements)) changeElement(element);
    for (const sheet of document.adoptedStyleSheets) changeSheet(sheet);
  };

  // The page can add styles later, and the parser adds them one by one. The
  // observer starts only when a page needs the exchange.
  const observer = new MutationObserver((records) => {
    if (!isExchanged()) return;
    for (const {addedNodes, target} of records) {
      const parent = target instanceof Element ? target : target.parentElement;
      if (parent instanceof HTMLStyleElement) changeElement(parent);
      for (const node of addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches(themedElements)) changeElement(node);
        for (const element of node.querySelectorAll(themedElements)) changeElement(element);
      }
    }
  });
  // The proxy gives the style sheet of each call to the function of the browser.
  // eslint-disable-next-line typescript/unbound-method
  CSSStyleSheet.prototype.insertRule = new Proxy(CSSStyleSheet.prototype.insertRule, {
    apply: (insertRule, sheet: CSSStyleSheet, values: [string, number?]) => {
      const position = insertRule.apply(sheet, values);
      const rule = sheet.cssRules[position];
      if (isExchanged() && rule !== undefined) changeRule(rule);
      return position;
    },
  });
  // A style sheet from a file has its rules only now.
  document.addEventListener("load", ({target}) => {
    if (!isExchanged()) return;
    if (target instanceof HTMLLinkElement || target instanceof HTMLStyleElement) changeElement(target);
  }, {capture: true});

  /** The queries of the page that ask for the theme, and their last answers. */
  const queries = new Set<WeakRef<MediaQueryList>>();
  const forgotten = new FinalizationRegistry<WeakRef<MediaQueryList>>((query) => {
    queries.delete(query);
  });
  const answers = new WeakMap<MediaQueryList, boolean>();
  window.matchMedia = (text: string): MediaQueryList => {
    if (!themeQuery.test(text)) return browserMedia(text);
    const media = browserMedia(text).media;
    const matches = (): boolean => browserMedia(mediaFor(media)).matches;
    // The browser never sends an event for this list, so only Review does.
    const query = browserMedia("not all");
    Object.defineProperties(query, {matches: {get: matches}, media: {value: media}});
    const reference = new WeakRef(query);
    queries.add(reference);
    forgotten.register(query, reference);
    answers.set(query, matches());
    return query;
  };
  const answerQueries = (): void => {
    for (const reference of queries) {
      const query = reference.deref();
      if (query === undefined || answers.get(query) === query.matches) continue;
      const {matches, media} = query;
      answers.set(query, matches);
      query.dispatchEvent(new MediaQueryListEvent("change", {matches, media}));
    }
  };

  let observes = false;
  const update = (): void => {
    if (isExchanged() && !observes) {
      observes = true;
      observer.observe(document, {characterData: true, childList: true, subtree: true});
    }
    if (observes) changeAll();
    answerQueries();
  };
  darkDevice.addEventListener("change", update);
  // A query can also name the size of the window.
  window.addEventListener("resize", answerQueries);
  window.addEventListener("message", (event: MessageEvent<unknown>) => {
    if (event.source !== window.parent) return;
    const message = String(event.data);
    if (!message.startsWith(setPrefix)) return;
    // The page does not know this message.
    event.stopImmediatePropagation();
    chosen = message.slice(setPrefix.length);
    update();
  });
  update();
}
