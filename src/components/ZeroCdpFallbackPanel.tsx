import { copyClipboardStep } from '../lib/clipboardStep.ts';
import { SERVICE_NOW_SYS_ID, serviceNowPrefill } from '../../packages/shared/serviceNow.ts';
import { useId, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowCounterClockwise,
  ArrowSquareOut,
  BookmarkSimple,
  Check,
  ClipboardText,
  Copy,
  LinkSimple,
} from '@phosphor-icons/react';
import { DEFAULT_ZERO_CDP_DRAFT, useFactory } from '@/data/store';
import { SPRING_CHECK, SPRING_INDICATOR } from '@/lib/motion';
import {
  PORTAL_SELECTORS,
  buildAutofillBookmarkletHref,
  buildAutofillConsoleScript,
  buildRecorderBookmarkletHref,
  deriveBookmarkletParams,
  type PortalKey,
} from '@/lib/zeroCdpBookmarklets';
import type { OnboardingApp } from '../data/executionData';
import { BlurCrossfade } from './uipros/blur-crossfade';
import { CopyButton } from './uipros/copy-button';
import { NumberTicker } from './uipros/number-ticker';
import { ClassicSegmentedControl, type ClassicSegmentOption } from './uipros/segmented-control';

type FallbackTab = 'stepper' | 'bookmarklet' | 'servicenow';

interface ZeroCdpFallbackPanelProps {
  app: OnboardingApp;
}

const PORTAL_OPTIONS: ClassicSegmentOption<PortalKey>[] = [
  { value: 'sailpoint', label: 'SailPoint' },
  { value: 'cyberark', label: 'CyberArk' },
  { value: 'servicenow', label: 'ServiceNow' },
];

export function ZeroCdpFallbackPanel({ app }: ZeroCdpFallbackPanelProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const { notifyCopied, zeroCdpDrafts, updateZeroCdpDraft, resetZeroCdpDraft } = useFactory();
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);
  const {
    tab,
    portal,
    fieldIdx: activeIndex,
    copiedIndices,
    sysId,
  } = zeroCdpDrafts[app.id] ?? DEFAULT_ZERO_CDP_DRAFT;
  const [copyPending, setCopyPending] = useState(false);
  const [copyError, setCopyError] = useState('');
  const { gheRepo } = app.derivedParams;
  const bookmarkletParams = useMemo(() => deriveBookmarkletParams(app), [app]);
  const { appId, namespace, costCenter, iamRole, vaultSafe } = bookmarkletParams;

  const stepperFields = useMemo(
    () => [
      { key: 'appId', label: 'App ID', value: appId },
      { key: 'namespace', label: 'Namespace', value: namespace },
      { key: 'iamRole', label: 'IAM Role', value: iamRole },
      { key: 'costCenter', label: 'Cost Center', value: costCenter },
      { key: 'vaultSafe', label: 'Vault Safe', value: vaultSafe },
      { key: 'gheRepo', label: 'GHE Repo', value: gheRepo },
    ],
    [costCenter, gheRepo, iamRole, appId, namespace, vaultSafe],
  );

  const stepperPanelId = `${panelId}-stepper`;
  const bookmarkletPanelId = `${panelId}-bookmarklet`;
  const servicenowPanelId = `${panelId}-servicenow`;

  const tabOptions = useMemo<ClassicSegmentOption<FallbackTab>[]>(
    () => [
      {
        value: 'stepper',
        label: 'Clipboard Stepper',
        icon: <ClipboardText size={12} />,
        controls: stepperPanelId,
      },
      {
        value: 'bookmarklet',
        label: 'Bookmarklet',
        icon: <BookmarkSimple size={12} />,
        controls: bookmarkletPanelId,
      },
      {
        value: 'servicenow',
        label: 'ServiceNow URL',
        icon: <LinkSimple size={12} />,
        controls: servicenowPanelId,
      },
    ],
    [bookmarkletPanelId, servicenowPanelId, stepperPanelId],
  );

  const serviceNowUrl = SERVICE_NOW_SYS_ID.test(sysId.trim())
    ? serviceNowPrefill(PORTAL_SELECTORS.servicenow.origin, sysId.trim(), bookmarkletParams).url
    : null;

  const targetReady = portal !== 'servicenow' || Boolean(serviceNowUrl);
  const autofillBookmarklet = useMemo(
    () => (targetReady ? buildAutofillBookmarkletHref(app, portal, sysId) : null),
    [app, portal, sysId, targetReady],
  );

  const consoleScript = useMemo(
    () => (targetReady ? buildAutofillConsoleScript(app, portal, sysId) : null),
    [app, portal, sysId, targetReady],
  );

  const recorderBookmarklet = useMemo(
    () => (targetReady ? buildRecorderBookmarkletHref(app, portal, sysId) : null),
    [app, portal, sysId, targetReady],
  );

  const copiedKeys = new Set(
    stepperFields.filter((_, i) => copiedIndices.includes(i)).map((f) => f.key),
  );
  const copiedCount = copiedKeys.size;
  const allCopied = copiedCount === stepperFields.length;

  const handleCopyStep = async (index: number) => {
    const field = stepperFields[index];
    if (!field || copyPending) return;
    setCopyPending(true);
    setCopyError('');
    try {
      const progress = await copyClipboardStep(
        navigator.clipboard,
        stepperFields,
        copiedKeys,
        index,
      );
      await updateZeroCdpDraft(app.id, {
        copiedIndices: stepperFields.flatMap((f, i) => (progress.copiedKeys.has(f.key) ? [i] : [])),
        fieldIdx: progress.nextIndex,
      });
      notifyCopied(`${field.label} (${field.value})`);
    } catch {
      setCopyError(
        `Could not copy ${field.label}. Allow clipboard access or select and copy the value manually.`,
      );
    } finally {
      setCopyPending(false);
    }
  };

  const handleResetStepper = () => {
    void updateZeroCdpDraft(app.id, { copiedIndices: [], fieldIdx: 0 });
    setCopyError('');
  };

  const currentField = stepperFields[activeIndex] ?? stepperFields[0];

  return (
    <div
      className="pt-4"
      style={{
        borderTop: '1px solid var(--border-hairline)',
      }}
    >
      <button
        className="flex w-full items-center justify-between gap-2 py-2 text-left text-[12px]"
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <span>
          <strong>Zero-CDP Fallback</strong> ·{' '}
          {expanded ? 'Zero-CDP manual fallback' : 'Expand if local CDP :9222 is blocked'}
        </span>
        <span aria-hidden="true">{expanded ? '−' : '+'}</span>
      </button>
      {expanded && (
        <>
          {/* Clean hairline section header + Segmented Tabs (no nested outer box) */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
            <button
              className="btn-ghost"
              disabled={copyPending}
              onClick={() => {
                void resetZeroCdpDraft(app.id);
                setCopyError('');
              }}
            >
              Reset app draft
            </button>
            <ClassicSegmentedControl<FallbackTab>
              aria-label="Zero-CDP fallback methods"
              kind="tabs"
              size="sm"
              value={tab}
              onChange={(tab) => void updateZeroCdpDraft(app.id, { tab })}
              options={tabOptions}
            />
          </div>

          {(tab === 'servicenow' || (tab === 'bookmarklet' && portal === 'servicenow')) && (
            <label
              className="mb-3 flex flex-col gap-1.5 text-[12px] font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span>Catalog item sys_id (32 hexadecimal characters)</span>
              <input
                type="text"
                className="h-8 rounded-[3px] border px-2.5 font-mono text-[12.5px] outline-none transition-colors"
                style={{
                  background: 'var(--bg-surface)',
                  borderColor: sysId && !serviceNowUrl ? 'var(--rose)' : 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
                placeholder="e.g. 9f8e7d6c5b4a32109f8e7d6c5b4a3210"
                value={sysId}
                onChange={(event) => void updateZeroCdpDraft(app.id, { sysId: event.target.value })}
                aria-invalid={Boolean(sysId && !serviceNowUrl)}
                spellCheck={false}
              />
              {sysId && !serviceNowUrl && (
                <span className="text-[11.5px]" style={{ color: 'var(--rose-text)' }}>
                  Must be exactly 32 hexadecimal characters (0–9, a–f).
                </span>
              )}
            </label>
          )}

          <BlurCrossfade id={tab} duration={140} blur={2} morph="none">
            {/* T5: Clipboard Stepper */}
            {tab === 'stepper' && currentField && (
              <div
                id={`${panelId}-stepper`}
                role="tabpanel"
                aria-label="Clipboard Stepper"
                className="flex flex-col gap-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-[12px] min-w-0">
                    {allCopied ? (
                      <span
                        className="inline-flex items-center gap-1.5 text-[12px] font-medium tabular-nums"
                        style={{ color: 'var(--emerald-text)' }}
                      >
                        <Check size={13} weight="bold" />
                        <span>
                          <span className="font-mono">
                            {stepperFields.length}/{stepperFields.length}
                          </span>{' '}
                          copied
                        </span>
                      </span>
                    ) : (
                      <>
                        <span style={{ color: 'var(--text-secondary)' }}>Next field:</span>
                        <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                          {currentField.label}
                        </span>
                        <span
                          className="px-2 py-0.5 rounded-[2px] text-[11.5px] truncate max-w-[320px] font-mono"
                          style={{
                            background: 'var(--accent-soft)',
                            color: 'var(--accent-text)',
                            border: '1px solid var(--accent-border)',
                          }}
                        >
                          {currentField.value}
                        </span>
                        <span
                          className="font-mono text-[11px] tabular-nums"
                          style={{ color: 'var(--text-tertiary)' }}
                        >
                          (<NumberTicker value={copiedCount} duration={200} />/
                          {stepperFields.length})
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {!allCopied && (
                      <button
                        type="button"
                        disabled={copyPending}
                        onClick={handleResetStepper}
                        className="btn-ghost h-7 px-2 text-[11.5px]"
                      >
                        <ArrowCounterClockwise size={12} />
                        <span>Reset</span>
                      </button>
                    )}
                    {/* Demoted to secondary with subtle accent outline so Run Portal Autofill stays single solid primary CTA */}
                    <button
                      type="button"
                      disabled={copyPending}
                      onClick={() =>
                        allCopied ? handleResetStepper() : handleCopyStep(activeIndex)
                      }
                      className="btn-secondary h-7 px-3 text-[12px]"
                      style={
                        allCopied
                          ? undefined
                          : {
                              borderColor: 'var(--accent-border)',
                              color: 'var(--accent-text)',
                            }
                      }
                    >
                      {allCopied ? (
                        <>
                          <Check size={12} weight="bold" color="var(--emerald-text)" />
                          <span>Done · Reset</span>
                        </>
                      ) : (
                        <>
                          <Copy size={12} />
                          <span>Copy &amp; Next</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {copyError && (
                  <p
                    role="alert"
                    className="rounded-[3px] border px-3 py-2 text-[12px]"
                    style={{
                      background: 'var(--rose-soft)',
                      borderColor: 'var(--signal-danger-line)',
                      color: 'var(--rose-text)',
                    }}
                  >
                    {copyError}
                  </p>
                )}

                {/* Single hairline-divided grid (eliminates 6 nested bordered cards) */}
                <div
                  className="grid grid-cols-2 sm:grid-cols-3 gap-px overflow-hidden rounded-[3px]"
                  style={{
                    background: 'var(--border-hairline)',
                    border: '1px solid var(--border-hairline)',
                  }}
                >
                  {stepperFields.map((field, idx) => {
                    const isDone = copiedKeys.has(field.key);
                    const isCurrent = !allCopied && idx === activeIndex;
                    return (
                      <button
                        key={field.key}
                        type="button"
                        disabled={copyPending}
                        onClick={() => handleCopyStep(idx)}
                        data-selected={isCurrent || undefined}
                        className="row-item relative text-left px-3 py-2 cursor-pointer"
                        style={{
                          background: isCurrent ? 'var(--bg-elevated)' : 'var(--bg-surface)',
                        }}
                      >
                        {isCurrent && (
                          <motion.span
                            layoutId={
                              prefersReducedMotion ? undefined : `stepper-current-${app.id}`
                            }
                            transition={prefersReducedMotion ? { duration: 0 } : SPRING_INDICATOR}
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
                            style={{
                              background: 'var(--accent)',
                            }}
                          />
                        )}
                        <div className="relative z-[1] flex items-center justify-between text-[11px] mb-0.5">
                          <span
                            className="font-medium"
                            style={{
                              color: isCurrent ? 'var(--accent-text)' : 'var(--text-secondary)',
                            }}
                          >
                            {idx + 1}. {field.label}
                          </span>
                          <AnimatePresence initial={false}>
                            {isDone && (
                              <motion.span
                                key="done"
                                initial={
                                  prefersReducedMotion ? { opacity: 1 } : { scale: 0.5, opacity: 0 }
                                }
                                animate={{ scale: 1, opacity: 1 }}
                                exit={{ opacity: 0 }}
                                transition={prefersReducedMotion ? { duration: 0 } : SPRING_CHECK}
                                className="inline-flex"
                                style={{ color: 'var(--emerald-text)' }}
                              >
                                <Check size={11} weight="bold" />
                              </motion.span>
                            )}
                          </AnimatePresence>
                        </div>
                        <div
                          className="relative z-[1] text-[11.5px] truncate tabular-nums font-mono"
                          style={{
                            color: 'var(--text-primary)',
                          }}
                        >
                          {field.value}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* T2: Zero-CDP Bookmarklet */}
            {tab === 'bookmarklet' && (
              <div
                id={`${panelId}-bookmarklet`}
                role="tabpanel"
                aria-label="Bookmarklet"
                className="flex flex-col gap-3 rounded-[3px] p-3.5"
                style={{
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <ClassicSegmentedControl<PortalKey>
                    aria-label="Target enterprise portal"
                    kind="radio"
                    size="sm"
                    value={portal}
                    onChange={(portal) => void updateZeroCdpDraft(app.id, { portal })}
                    options={PORTAL_OPTIONS}
                  />

                  {recorderBookmarklet && autofillBookmarklet && consoleScript && (
                    <div className="flex items-center gap-2">
                      <CopyButton
                        text={recorderBookmarklet}
                        label="Copy Recorder"
                        copiedLabel="Copied Recorder"
                        variant="secondary"
                        icon="record"
                        onCopied={() =>
                          notifyCopied(`${PORTAL_SELECTORS[portal].label} recorder bookmarklet`)
                        }
                      />
                      <CopyButton
                        text={autofillBookmarklet}
                        label="Copy Autofill"
                        copiedLabel="Copied Autofill"
                        variant="secondary"
                        accentOutline
                        onCopied={() =>
                          notifyCopied(`${PORTAL_SELECTORS[portal].label} autofill bookmarklet`)
                        }
                      />
                      <CopyButton
                        text={consoleScript}
                        label="Copy Console"
                        copiedLabel="Copied Console"
                        variant="secondary"
                        onCopied={() =>
                          notifyCopied(`${PORTAL_SELECTORS[portal].label} console script`)
                        }
                      />
                    </div>
                  )}
                </div>

                <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                  {targetReady
                    ? `Open ${PORTAL_SELECTORS[portal].label} in your SSO session, then run the bookmark or paste the console script in DevTools to prefill ${PORTAL_SELECTORS[portal].fields.length} fields for review.`
                    : 'Enter the catalog item sys_id to create bookmarks for that item.'}
                </div>
              </div>
            )}

            {/* T1: ServiceNow Prefill Deep-Link */}
            {tab === 'servicenow' && (
              <div
                id={`${panelId}-servicenow`}
                role="tabpanel"
                aria-label="ServiceNow URL"
                className="flex flex-col gap-2.5 rounded-[3px] p-3.5"
                style={{
                  background: 'var(--bg-subtle)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    ServiceNow Catalog Item deep-link (
                    <code
                      className="mono rounded-[4px] px-1 py-0.5 text-[11px]"
                      style={{
                        background: 'var(--bg-active)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      sysparm_variable_values
                    </code>{' '}
                    JSON prefill)
                  </span>
                  {serviceNowUrl && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <CopyButton
                        text={serviceNowUrl}
                        label="Copy URL"
                        copiedLabel="Copied URL"
                        variant="secondary"
                        onCopied={() => notifyCopied('ServiceNow prefill URL')}
                      />
                      <a
                        href={serviceNowUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-secondary h-7 px-2.5 text-[12px] no-underline"
                        style={{
                          borderColor: 'var(--accent-border)',
                          color: 'var(--accent-text)',
                        }}
                      >
                        <span>Open Form</span>
                        <ArrowSquareOut size={12} />
                      </a>
                    </div>
                  )}
                </div>

                {serviceNowUrl && (
                  <div
                    className="px-2.5 py-2 rounded-[2px] text-[11px] truncate font-mono"
                    style={{
                      background: 'var(--bg-canvas)',
                      border: '1px solid var(--border-hairline)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {serviceNowUrl}
                  </div>
                )}
              </div>
            )}
          </BlurCrossfade>
        </>
      )}
    </div>
  );
}
