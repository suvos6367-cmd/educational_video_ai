import type { Message } from '../core/types';
import { SourceTag } from './Chip';

export function ChatLine({ m, compact }: { m: Message; compact?: boolean }) {
  return (
    <div className={`line msg-${m.role} ${compact ? 'compact' : ''}`}>
      <span className="who">
        {m.role === 'jarvis' ? 'JARVIS' : m.role === 'user' ? 'YOU' : 'SYS'}
      </span>
      <span className="tx">{m.text}</span>
      {!compact && <SourceTag source={m.source} />}
    </div>
  );
}
