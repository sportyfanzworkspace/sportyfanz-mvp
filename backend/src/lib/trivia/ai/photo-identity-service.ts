function trustedUrl(
  value: unknown,
  hostname: string
): URL | null {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 2000 ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return null;
  }

  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.hostname !== hostname ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }

    return url;
  } catch {
    return null;
  }
}

export function canonicalTriviaPhotoSource(
  value: unknown
): string | null {
  const url = trustedUrl(
    value,
    "commons.wikimedia.org"
  );

  if (!url) {
    return null;
  }

  try {
    const pathname =
      decodeURIComponent(url.pathname);

    if (
      !pathname.startsWith("/wiki/File:") ||
      /[<>\u0000-\u001f\u007f]/.test(pathname)
    ) {
      return null;
    }

    const title = pathname
      .slice("/wiki/File:".length)
      .normalize("NFC")
      .replace(/[_\s]+/g, " ")
      .trim();

    if (
      !title ||
      /[<>\u0000-\u001f\u007f]/.test(title)
    ) {
      return null;
    }

    // Wikimedia file titles use first-letter
    // capitalization. Preserve the remaining
    // filename case.
    const normalizedTitle =
      title.charAt(0).toUpperCase() +
      title.slice(1);

    return "commons-file:" + normalizedTitle;
  } catch {
    return null;
  }
}

export function canonicalTriviaPhotoImage(
  value: unknown
): string | null {
  const url = trustedUrl(
    value,
    "upload.wikimedia.org"
  );

  if (!url) {
    return null;
  }

  try {
    let pathname =
      decodeURIComponent(url.pathname)
        .normalize("NFC");

    if (
      !pathname ||
      pathname === "/" ||
      /[<>\u0000-\u001f\u007f]/.test(pathname)
    ) {
      return null;
    }

    // Standard Commons thumbnails and original
    // files share the same underlying identity.
    const thumbnail = pathname.match(
      /^\/wikipedia\/commons\/thumb\/([0-9a-f]\/[0-9a-f]{2}\/[^/]+)\/[^/]+$/i
    );

    if (thumbnail) {
      pathname =
        "/wikipedia/commons/" + thumbnail[1];
    }

    // Query strings and fragments do not
    // distinguish the underlying photograph.
    return "wikimedia-image:" + pathname;
  } catch {
    return null;
  }
}
