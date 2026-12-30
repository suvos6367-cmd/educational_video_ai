import { useStore } from '../state/store';
import type { ReplySource } from '../core/types';

const SOURCE_LABEL: Record<ReplySource, string> = {
  onboard: 'intent core',
  planner: 'planner',
  llm: 'model link',
  bridge: 'robot',
  safety: 'safety',
};

export function Chip({
  label,
  value,
  tone = 'idle',
  bar,
}: {
  label: string;
  value: string;
  tone?: 'ok' | 'warn' | 'danger' | 'idle';
  bar?: number;
}) {
  return (
    <div className={`chip chip-${tone}`}>
      <span className="chip-label">{label}</span>
      <span className="chip-value">{value}</span>
      {bar !== undefined && (
        <span className="chip-bar">
          <span style={{ width: `${Math.max(0, Math.min(1, bar)) * 100}%` }} />
        </span>
      )}
    </div>
  );
}

export function SourceTag({ source }: { source?: ReplySource }) {
  if (!source) return null;
  return <span className={`src-tag src-${source}`}>{SOURCE_LABEL[source]}</span>;
}

export function useRobotTick() {
  return useStore((s) => s.tick);
}
