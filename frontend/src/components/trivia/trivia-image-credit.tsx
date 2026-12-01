export type TriviaImageAttribution = {
  author: string;
  title: string;
  sourceUrl: string;
  license: string;
  licenseUrl: string;
  modification: string;
};

export function TriviaImageCredit({
  attribution,
}: {
  attribution?: TriviaImageAttribution | null;
}) {
  if (!attribution) {
    return null;
  }

  return (
    <div className="sf-trivia-image-credit">
      <span>
        Photo: {attribution.title}
        {" — "}
        {attribution.author}
      </span>

      <span>
        <a
          href={attribution.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          Wikimedia Commons
        </a>

        {" · "}

        <a
          href={attribution.licenseUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          {attribution.license}
        </a>
      </span>

      <span>
        {attribution.modification}
      </span>
    </div>
  );
}
