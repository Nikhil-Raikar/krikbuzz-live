import { useState } from 'react';
import { ballLabel, ballSymbol, type Ball } from '../../../shared/cricket';
import type { Summary } from '../useMatch';
import { chipClass } from './Hero';

export function Feed({ balls, summaries }: { balls: Ball[]; summaries: Summary[] }) {
  const [n, setN] = useState(30);
  if (!balls.length) return <p className="empty-state">Waiting for the first ball…</p>;
  const list = balls.slice(-n).reverse();
  return (
    <>
      {summaries.slice(0, 1).map(s => (
        <article className="card summary" key={`${s.game}.${s.innings}`}>
          <h3>{s.result ? 'Match summary' : 'Innings summary'} <span className="tag">{s.source === 'ai' ? 'AI' : 'Auto'}</span></h3>
          <p>{s.narrative}</p>
          <ul>{s.highlights.map(h => <li key={h}>{h}</li>)}</ul>
        </article>
      ))}
      <ol className="feed" aria-label="Ball by ball">
        {list.map(b => (
          <li key={b.seq} className={b.wicket ? 'is-wicket' : ''}>
            <span className="over">{ballLabel(b)}</span>
            <span className={`chip ${chipClass(b)}`}>{ballSymbol(b)}</span>
            <p>{b.commentary}{b.commentarySource === 'ai' && <span className="tag">AI</span>}</p>
          </li>
        ))}
      </ol>
      {balls.length > n && <button className="ghost wide" onClick={() => setN(n + 60)}>Show older balls</button>}
    </>
  );
}
