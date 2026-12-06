export function Marquee({ items, speed = 30, reverse = false, className = "", itemClass = "", sep = "✕", testid }) {
  const list = [...items, ...items];
  return (
    <div className={`marquee overflow-hidden whitespace-nowrap ${className}`} data-testid={testid}>
      <div className={`marquee-track ${reverse ? "reverse" : ""}`} style={{ "--speed": `${speed}s` }}>
        {list.map((t, i) => (
          <span key={i} className={`mx-6 inline-flex items-center gap-6 ${itemClass}`}>
            {t}
            <span className="text-accent">{sep}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
