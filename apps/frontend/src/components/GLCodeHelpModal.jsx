import { useEffect } from 'react'

// Plain-language explainer for the Account Codes screen: what to put in a new
// rule, and the order rules are tried in when a document is uploaded. Kept in
// sync with glMapper.ts / ACCOUNT_CODE_REFERENCE.md on the gateway.
export default function GLCodeHelpModal({ onClose }) {
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="gl-help-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-surface-card border border-surface-border rounded-lg w-full max-w-lg max-h-[85vh] overflow-auto"
      >
        <div className="px-5 py-4 border-b border-surface-border flex items-center justify-between sticky top-0 bg-surface-card">
          <h2 id="gl-help-title" className="text-sm font-medium text-white">How account code rules work</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-white/40 hover:text-white text-lg leading-none"
            aria-label="Close"
          >
            ×
          </button>
        </div>

        <div className="px-5 py-4 space-y-5 text-xs text-white/60 leading-relaxed">
          <section className="space-y-2">
            <h3 className="text-white/80 font-medium text-sm">Adding a rule</h3>
            <p>
              Every rule needs an <span className="text-white/80">Account Code</span> (e.g.{' '}
              <span className="font-mono text-white/80">6010/000</span>) and an{' '}
              <span className="text-white/80">Account Label</span> (e.g. “Purchases - HQ”). That is the
              code the rule outputs onto a transaction.
            </p>
            <p>Then decide <span className="text-white/80">how</span> the rule should match by filling in one of:</p>
            <ul className="space-y-1.5 list-disc list-inside">
              <li>
                <span className="text-white/80">Keywords</span> — words to look for in the transaction
                description, comma-separated (e.g. <span className="font-mono">goods returned, retur</span>).
              </li>
              <li>
                <span className="text-white/80">Vendor Code</span> — applies to every row from that vendor.
              </li>
              <li>
                <span className="text-white/80">Vendor Code + Doc Category / Outlet / Invoice Prefix</span> —
                applies to only some of that vendor’s rows. These three always need a Vendor Code; on
                their own they can never match anything.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h3 className="text-white/80 font-medium text-sm">How a rule is chosen when you upload a document</h3>
            <p>
              For each line on the statement the system already knows the vendor and the document type.
              It then looks for a matching rule in this order and <span className="text-white/80">stops at the first match</span>:
            </p>
            <ol className="space-y-1.5 list-decimal list-inside">
              <li><span className="text-white/80">Payments are handled first</span> — rows with Doc Category PAYMENT are skipped on purpose. They get no account code and are approved automatically.</li>
              <li><span className="text-white/80">Vendor + Doc Category</span> — e.g. this vendor’s credit notes.</li>
              <li><span className="text-white/80">Vendor + Outlet</span> — e.g. bills from outlet F5080 vs F5063.</li>
              <li><span className="text-white/80">Vendor + Invoice Prefix</span> — e.g. reference numbers starting “CH”.</li>
              <li><span className="text-white/80">Keywords</span> — first matching rule top-to-bottom wins, and beats a plain Vendor rule.</li>
              <li><span className="text-white/80">Vendor alone</span> — that vendor’s default, used only when nothing above matched.</li>
              <li><span className="text-white/80">No match</span> — the row is sent for manual review instead of being guessed.</li>
            </ol>
            <p className="text-white/40">
              The ▲▼ arrows only change the order <span className="text-white/60">Keyword</span> rules are
              checked in. Reordering a Vendor rule has no effect.
            </p>
          </section>
        </div>

        <div className="px-5 py-3 border-t border-surface-border flex justify-end sticky bottom-0 bg-surface-card">
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-medium px-3 py-1.5 rounded bg-accent hover:bg-accent/90 text-white transition-colors"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  )
}
