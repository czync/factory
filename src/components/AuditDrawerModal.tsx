import { useMemo, useState } from 'react';
import { Cpu, Lock, Pulse, ShieldCheck, User } from '@phosphor-icons/react';
import { useFactory, type AuditChainVerification } from '@/data/store';
import type { AuditEvent } from '@/data/types';
import { shortHash } from '@/lib/crypto';
import { NativeDialog } from './NativeDialog';
import { AppIcon } from './ui/Icon';
import { Badge, Button, EmptyState, HairlineTabs, StatusDot } from './ui/Primitives';
import { AgentLedger, type LedgerEntry } from './uipros/agent-ledger-clean';
import { BlurCrossfade } from './uipros/blur-crossfade';
import { ShimmerText } from './uipros/shimmer-loader';
import { Loading, Skeleton } from './uipros/skeleton-clean';

export interface AuditDrawerModalProps {
  open: boolean;
  onClose: () => void;
}

type CategoryFilter = 'ALL' | AuditEvent['category'];

const LEDGER_NOW = Date.UTC(2027, 2, 22, 12, 0, 0);

function parseLedgerTimestamp(ts: string, fallbackMs: number): number {
  const trimmed = ts.trim();
  const iso = trimmed.includes('T') ? trimmed : `${trimmed.replace(' ', 'T')}Z`;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : fallbackMs;
}

export function AuditDrawerModal({ open, onClose }: AuditDrawerModalProps) {
  const { auditLog, verifyAuditChain } = useFactory();
  const [filter, setFilter] = useState<CategoryFilter>('ALL');
  const [verification, setVerification] = useState<AuditChainVerification | null>(null);
  const [verifying, setVerifying] = useState(false);

  const { atById, clockNow } = useMemo(() => {
    const map = new Map<string, number>();
    let prevAt = LEDGER_NOW - 7 * 86_400_000;
    let maxAt = LEDGER_NOW;

    auditLog.forEach((evt, index) => {
      const parsed = parseLedgerTimestamp(evt.timestamp, prevAt + 60_000);
      const at =
        parsed > prevAt ? parsed : Math.max(prevAt + 1_000, LEDGER_NOW - 30_000 + index * 1_000);
      map.set(evt.id, at);
      prevAt = at;
      if (at > maxAt) {
        maxAt = at;
      }
    });

    return { atById: map, clockNow: maxAt };
  }, [auditLog]);

  const filtered = useMemo(
    () =>
      [...auditLog].reverse().filter((evt) => (filter === 'ALL' ? true : evt.category === filter)),
    [auditLog, filter],
  );

  const ledgerEntries = useMemo<LedgerEntry[]>(
    () =>
      filtered.map((evt) => {
        const ExecIcon =
          evt.executorType === 'HUMAN' ? User : evt.executorType === 'AGENT' ? Cpu : Pulse;

        return {
          id: evt.id,
          action: evt.summary,
          target: evt.unitId ?? evt.category,
          system: evt.sourceType,
          icon: <AppIcon icon={ExecIcon} weight="duotone" />,
          at: atById.get(evt.id) ?? LEDGER_NOW,
          change: [shortHash(evt.prevEventHash, 12), shortHash(evt.currentEventHash, 12)],
          reversible: false,
        };
      }),
    [atById, filtered],
  );

  const agentEvents = useMemo(
    () => filtered.filter((evt) => Boolean(evt.agentMetadata)),
    [filtered],
  );

  const verificationBannerId = verifying
    ? 'verifying'
    : verification
      ? `${verification.valid ? 'valid' : 'invalid'}-${verification.checkedCount}-${verification.verifiedAt}`
      : `idle-${auditLog.length}`;

  const handleVerify = async () => {
    setVerifying(true);
    try {
      const result = await verifyAuditChain();
      setVerification(result);
    } finally {
      setVerifying(false);
    }
  };

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title="SHA-256 Audit Ledger"
      headerExtra={
        <Button
          variant="primary"
          size="sm"
          onClick={() => void handleVerify()}
          disabled={verifying}
        >
          <AppIcon icon={ShieldCheck} weight="duotone" />
          <span>{verifying ? 'Verifying…' : 'Verify Chain'}</span>
        </Button>
      }
    >
      <div className="space-y-4">
        <BlurCrossfade id={verificationBannerId} duration={160} blur={2} morph="none">
          <div className="mcp-well flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
            {verifying ? (
              <ShimmerText duration={1.4} className="text-[12px] font-medium">
                Verifying {auditLog.length} SHA-256 chain entries…
              </ShimmerText>
            ) : verification ? (
              verification.valid ? (
                <StatusDot
                  tone="ok"
                  label="Hash chain verified"
                  sublabel={`${verification.checkedCount} records · ${verification.verifiedAt}`}
                  mono
                />
              ) : (
                <StatusDot
                  tone="danger"
                  label={`Chain break: ${verification.brokenEventId ?? 'UNKNOWN'}`}
                  sublabel={verification.verifiedAt}
                  mono
                />
              )
            ) : (
              <StatusDot tone="accent" label={`${auditLog.length} immutable records`} />
            )}

            <span
              className="inline-flex items-center gap-1.5 text-[11.5px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              <AppIcon icon={Lock} weight="duotone" />
              S3 Object Lock
            </span>
          </div>
        </BlurCrossfade>

        <HairlineTabs<CategoryFilter>
          ariaLabel="Filter audit events by category"
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'ALL', label: 'All', count: auditLog.length },
            {
              value: 'DECISION',
              label: 'Decisions',
              count: auditLog.filter((e) => e.category === 'DECISION').length,
              dotTone: 'warn',
            },
            {
              value: 'FACT',
              label: 'Facts',
              count: auditLog.filter((e) => e.category === 'FACT').length,
              dotTone: 'accent',
            },
            {
              value: 'EXECUTION',
              label: 'Executions',
              count: auditLog.filter((e) => e.category === 'EXECUTION').length,
              dotTone: 'ok',
            },
          ]}
        />

        {verifying ? (
          <Loading
            label="Verifying SHA-256 audit hash chain"
            className="rounded-[3px] border overflow-hidden"
            style={{
              borderColor: 'var(--border-hairline)',
              background: 'var(--bg-surface)',
            }}
          >
            {[86, 72, 90, 68].map((w, idx) => (
              <div
                key={idx}
                className="flex items-center justify-between gap-4 px-4 py-3"
                style={{
                  borderBottom: idx === 3 ? 'none' : '1px solid var(--border-hairline)',
                }}
              >
                <div className="flex-1 min-w-0 space-y-1.5">
                  <Skeleton line width={`${w}%`} height={11} radius={2} />
                  <Skeleton width={164} height={9} radius={2} />
                </div>
                <Skeleton width={92} height={16} radius={2} />
              </div>
            ))}
          </Loading>
        ) : filtered.length === 0 ? (
          <EmptyState title="No audit events" />
        ) : (
          <div className="space-y-4">
            <AgentLedger
              title="Append-Only Ledger"
              agent="AWS S3 Object Lock"
              now={clockNow}
              entries={ledgerEntries}
            />

            {agentEvents.length > 0 && (
              <section aria-label="Agent delegation trace" className="space-y-2">
                <h3
                  className="text-[12.5px] font-semibold tracking-[-0.015em]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  Agent Delegation Trace
                </h3>
                <div
                  className="rounded-[3px] overflow-hidden"
                  style={{
                    border: '1px solid var(--border-hairline)',
                    background: 'var(--bg-surface)',
                  }}
                >
                  {agentEvents.map((evt, idx) => (
                    <div
                      key={evt.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-[11.5px]"
                      style={{
                        borderBottom:
                          idx === agentEvents.length - 1
                            ? 'none'
                            : '1px solid var(--border-hairline)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="font-mono-tabular font-semibold shrink-0"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {evt.id}
                        </span>
                        {evt.unitId && <Badge mono>{evt.unitId}</Badge>}
                        <span className="truncate">{evt.agentMetadata?.tool}</span>
                        <span
                          className="hidden sm:inline font-mono-tabular text-[11px] shrink-0"
                          style={{ color: 'var(--text-tertiary)' }}
                        >
                          {evt.agentMetadata?.onBehalfOf}
                        </span>
                      </div>
                      <time
                        className="font-mono-tabular text-[11px] shrink-0"
                        style={{ color: 'var(--text-tertiary)' }}
                      >
                        {evt.timestamp}
                      </time>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </NativeDialog>
  );
}
