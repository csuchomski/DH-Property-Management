// A Google map of an address (no API key needed), with a link to open it in Google Maps.
export default function MapEmbed({ address, height = 260 }: { address: string; height?: number }) {
  const q = encodeURIComponent(address);
  return (
    <div className="map-embed">
      <iframe
        title={`Map of ${address}`}
        src={`https://www.google.com/maps?q=${q}&output=embed`}
        height={height}
        loading="lazy"
        referrerPolicy="no-referrer-when-downgrade"
        allowFullScreen
      />
      <a href={`https://www.google.com/maps/search/?api=1&query=${q}`} target="_blank" rel="noopener noreferrer">
        Open in Google Maps
      </a>
    </div>
  );
}
