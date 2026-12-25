import type { Moment } from '../fx';

export function Celebration({ kind, who }: { kind: Moment; who: string }) {
  return (
    <div className={`moment ${kind}`} aria-hidden="true">
      {kind === 'wicket' ? (
        <svg viewBox="0 0 200 160" className="stumps">
          {[70, 100, 130].map((x, i) => <rect key={x} className={`stump s${i}`} x={x - 5} y="50" width="10" height="100" rx="5" />)}
          <rect className="bail left" x="72" y="42" width="28" height="8" rx="4" /><rect className="bail right" x="101" y="42" width="28" height="8" rx="4" />
          <circle className="bowled" r="13" cx="100" cy="95" />
        </svg>
      ) : <span className="flyball" />}
      <strong>{kind === 'wicket' ? 'HOWZAT!' : kind === 'six' ? 'SIXER!' : 'FOUR!'}</strong>
      <em>{who}</em>
      {kind === 'six' && Array.from({ length: 24 }, (_, i) => (
        <span key={i} className="confetti" style={{ left: `${(i * 41) % 100}%`, animationDelay: `${(i % 7) * 0.08}s`, background: ['#ffd23f', '#e0263c', '#38bdf8', '#34d399'][i % 4] }} />
      ))}
    </div>
  );
}
