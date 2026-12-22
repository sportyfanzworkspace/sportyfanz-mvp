export type TriviaImageAttribution = {
  author: string;
  title: string;
  sourceUrl: string;
  license: string;
  licenseUrl: string;
  modification: string;
  additionalCredits?: TriviaImageAttribution[];
};

export function TriviaImageCredit({
  attribution,
}: {
  attribution?: TriviaImageAttribution | null;
}) {
  if (!attribution) {
    return null;
  }

  const credits = [
    attribution,
    ...(attribution.additionalCredits ?? []),
  ];

  return (
    <>
      {credits.map((credit, index) => (
        <TriviaSinglePhotoCredit
          key={`${credit.sourceUrl}:${index}`}
          attribution={credit}
        />
      ))}
    </>
  );
}

function TriviaSinglePhotoCredit({
  attribution,
}: {
  attribution: TriviaImageAttribution;
}) {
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
