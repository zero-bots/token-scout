// Share link: X and Telegram read the picture from the meta tags; people are sent on to the report.
export async function generateMetadata({ params }) {
  const { mint } = await params;
  const img = `https://scout.zerobots.network/api/card?q=${encodeURIComponent(mint)}`;
  return {
    title: "Token Scout report",
    description: "Solana token checks with sources: liquidity, holders, LP, creator, sell quote.",
    openGraph: { images: [{ url: img, width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", images: [img] },
  };
}

export default async function Share({ params }) {
  const { mint } = await params;
  const to = `/?q=${encodeURIComponent(mint)}`;
  return (
    <main>
      <meta httpEquiv="refresh" content={`0;url=${to}`} />
      <p><a href={to}>Open the Token Scout report</a></p>
    </main>
  );
}
