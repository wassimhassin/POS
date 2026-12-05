// Phase 2.4H: source = the approved Owner Dashboard design (Ventes + order drawer), extracted to sales.design.html; fixed 7 % VAT lines removed (no tax configuration); the role preview lists the signed-in member’s real rights.
// GENERATED from the approved design export by scripts/design-to-jsx.mjs: do not edit by hand.
// Structure, inline styles and pseudo-states are the design's own; behaviour lives in the view model.
import { Fragment } from 'react';
import { css } from '../lib/css';
import type { SalesVM } from './salesVm';

export const SalesViewCss = `.dsa-h0:hover { border-color:var(--line-2) !important; }
.dsa-h1:hover { background:var(--hover) !important; }
.dsa-h2:hover { background:var(--accent-soft) !important; }
.dsa-h3:hover { color:var(--ink) !important; }`;

export function SalesView({ vm }: { vm: SalesVM }) {
  return (
    <div style={css(`display:contents`)}>
      <div style={css(`display:flex;flex-direction:column;gap:${vm.ui.gap}px;animation:rise .5s cubic-bezier(.22,1,.36,1) both`)}>
        <section style={css(`display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:24px`)}>
          <div style={css(`min-width:0;flex:1 1 420px`)}>
            <div style={css(`font-size:12px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3)`)}>
              {vm.sales.eyebrow}
            </div>
            <h1 style={css(`margin:12px 0 0;font-family:'Instrument Serif',serif;font-weight:400;font-size:${vm.ui.h1}px;line-height:1;letter-spacing:-.015em`)}>
              {"Vos "}
              <em style={css(`font-style:italic`)}>
                {"ventes"}
              </em>
            </h1>
            <p style={css(`margin:14px 0 0;max-width:660px;font-size:15px;line-height:1.55;color:var(--ink-2);text-wrap:pretty`)}>
              {vm.sales.sub}
            </p>
          </div>
          <div style={css(`display:flex;align-items:center;gap:8px;flex-wrap:wrap`)}>
            <div data-pop="role" style={css(`position:relative`)}>
              <button onClick={vm.toggleRole} style={css(`height:42px;display:flex;align-items:center;gap:8px;padding:0 14px;border-radius:14px;background:var(--surface);border:1px solid var(--line);font-size:13px;white-space:nowrap`)} className="dsa-h0">
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--ink-2)`)}>
                  {"shield_person"}
                </span>
                <span style={css(`color:var(--ink-3)`)}>
                  {"Droits"}
                </span>
                <span style={css(`font-weight:600`)}>
                  {vm.sales.roleLabel}
                </span>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--ink-3)`)}>
                  {"expand_more"}
                </span>
              </button>
              <div style={css(`position:absolute;top:calc(100% + 8px);right:0;width:350px;max-width:calc(100vw - 32px);z-index:25;background:var(--pop);border:1px solid var(--line);border-radius:20px;box-shadow:var(--shadow-pop);padding:8px;opacity:${vm.pRole.op};transform:${vm.pRole.tf};pointer-events:${vm.pRole.pe};transform-origin:top right;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1)`)}>
                <div style={css(`padding:12px 12px 8px`)}>
                  <div style={css(`font-family:'Instrument Serif',serif;font-size:24px;line-height:1.1`)}>
                    {vm.sales.roleHead}
                  </div>
                  <div style={css(`font-size:12.5px;color:var(--ink-3);margin-top:4px;line-height:1.45`)}>
                    {vm.sales.roleHint}
                  </div>
                </div>
                {vm.sales.roles.map((r, i0) => (
                  <Fragment key={i0}>
                    <button onClick={r.pick} style={css(`width:100%;display:flex;gap:12px;align-items:flex-start;padding:12px;border-radius:14px;text-align:left;background:${r.bg}`)} className="dsa-h1">
                      <span style={css(`width:34px;height:34px;border-radius:10px;flex:none;display:grid;place-items:center;background:var(--hover);color:var(--ink-2)`)}>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                          {r.icon}
                        </span>
                      </span>
                      <span style={css(`flex:1;min-width:0`)}>
                        <span style={css(`display:block;font-size:14px;font-weight:600`)}>
                          {r.label}
                        </span>
                        <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:3px;line-height:1.45`)}>
                          {r.desc}
                        </span>
                      </span>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--accent);opacity:${r.check}`)}>
                        {"check"}
                      </span>
                    </button>
                  </Fragment>
                ))}
              </div>
            </div>
            <div data-pop="export" style={css(`position:relative`)}>
              <button onClick={vm.toggleExport} style={css(`height:42px;display:flex;align-items:center;gap:8px;padding:0 16px;border-radius:14px;background:var(--solid);color:var(--solid-ink);font-size:13px;font-weight:600;white-space:nowrap`)}>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                  {"download"}
                </span>
                {"Exporter "}
              </button>
              <div style={css(`position:absolute;top:calc(100% + 8px);right:0;width:370px;max-width:calc(100vw - 32px);z-index:25;background:var(--pop);border:1px solid var(--line);border-radius:20px;box-shadow:var(--shadow-pop);padding:8px;opacity:${vm.pExp.op};transform:${vm.pExp.tf};pointer-events:${vm.pExp.pe};transform-origin:top right;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1)`)}>
                <div style={css(`padding:12px 12px 8px`)}>
                  <div style={css(`font-family:'Instrument Serif',serif;font-size:24px;line-height:1.1`)}>
                    {"Exporter"}
                  </div>
                  <div style={css(`font-size:12.5px;color:var(--ink-3);margin-top:4px;line-height:1.45`)}>
                    {vm.sales.expSub}
                  </div>
                </div>
                {vm.sales.exports.map((e, i1) => (
                  <Fragment key={i1}>
                    <div>
                      <button onClick={e.run} style={css(`width:100%;display:flex;gap:12px;align-items:center;padding:12px;border-radius:14px;text-align:left;opacity:${e.op}`)} className="dsa-h1">
                        <span style={css(`width:36px;height:36px;border-radius:11px;flex:none;display:grid;place-items:center;background:var(--hover);color:var(--ink-2)`)}>
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1`)}>
                            {e.icon}
                          </span>
                        </span>
                        <span style={css(`flex:1;min-width:0`)}>
                          <span style={css(`display:block;font-size:13.5px;font-weight:600`)}>
                            {e.title}
                          </span>
                          <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap`)}>
                            {e.sub}
                          </span>
                        </span>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1;color:${e.rC};animation:${e.spin}`)}>
                          {e.rIcon}
                        </span>
                      </button>
                      <div style={css(`height:2px;margin:0 12px 4px;border-radius:1px;background:var(--track);opacity:${e.barOp};transition:opacity .3s`)}>
                        <div style={css(`height:100%;width:${e.w}%;border-radius:1px;background:var(--accent);transition:${e.tr}`)} />
                      </div>
                    </div>
                  </Fragment>
                ))}
              </div>
            </div>
          </div>
        </section>
        {vm.sales.preview && (
          <>
            <div style={css(`display:flex;align-items:center;gap:14px;padding:12px 16px;border-radius:16px;background:var(--accent-soft);font-size:13px;color:var(--ink);flex-wrap:wrap;animation:rise .4s ease both`)}>
              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1;color:var(--accent)`)}>
                {"visibility"}
              </span>
              <span style={css(`flex:1;min-width:220px;line-height:1.5`)}>
                <span style={css(`font-weight:600`)}>
                  {"Aperçu « "}
                  {vm.sales.roleLabel}
                  {" »"}
                </span>
                {" — "}
                {vm.sales.roleDesc}
              </span>
              <button onClick={vm.sales.exitPreview} style={css(`white-space:nowrap;flex:none;height:32px;padding:0 14px;border-radius:999px;background:var(--solid);color:var(--solid-ink);font-size:12.5px;font-weight:600`)}>
                {"Quitter l’aperçu"}
              </button>
            </div>
          </>
        )}
        {vm.stale.show && (
          <>
            <div style={css(`display:flex;align-items:center;gap:14px;padding:12px 16px;border-radius:16px;border:1px dashed var(--line-2);font-size:13px;color:var(--ink-2);flex-wrap:wrap;animation:rise .5s ease both`)}>
              <span style={css(`width:30px;height:16px;border-radius:4px;flex:none;background:repeating-linear-gradient(135deg,var(--warn) 0 2px,transparent 2px 5px)`)} />
              <span style={css(`flex:1;min-width:220px;line-height:1.5`)}>
                <span style={css(`font-weight:600;color:var(--ink)`)}>
                  {vm.stale.title}
                </span>
                {" "}
                {vm.stale.body}
              </span>
              <button onClick={vm.stale.open} style={css(`white-space:nowrap;height:32px;padding:0 14px;border-radius:999px;border:1px solid var(--line-2);font-size:12.5px;font-weight:500`)} className="dsa-h1">
                {"Voir le détail"}
              </button>
            </div>
          </>
        )}
        <section style={css(`display:flex;flex-wrap:wrap;row-gap:28px`)}>
          <div style={css(`flex:1.3 1 380px;min-width:0;padding-right:${vm.ui.heroPr}`)}>
            <div style={css(`display:flex;align-items:center;gap:10px;font-size:13px;color:var(--ink-2);font-weight:500`)}>
              {"Chiffre d’affaires"}
              <span style={css(`font-size:11.5px;padding:3px 9px;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-weight:600`)}>
                {vm.periodChip}
              </span>
              {vm.sales.mask && (
                <>
                  <span title="Montants masqués pour ce rôle" style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1;color:var(--ink-3)`)}>
                    {"lock"}
                  </span>
                </>
              )}
            </div>
            {vm.loading && (
              <>
                <div style={css(`margin-top:14px;width:68%;height:68px;border-radius:16px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                <div style={css(`margin-top:18px;width:44%;height:14px;border-radius:7px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
              </>
            )}
            {vm.ready && (
              <>
                <div style={css(`display:flex;align-items:baseline;gap:12px;margin-top:8px;flex-wrap:wrap`)}>
                  <span style={css(`font-family:'Instrument Serif',serif;font-size:${vm.ui.sNet}px;line-height:.95;letter-spacing:-.025em;font-variant-numeric:tabular-nums`)}>
                    {vm.sales.sum.net}
                  </span>
                  <span style={css(`font-size:15px;font-weight:600;color:var(--ink-2);letter-spacing:.03em`)}>
                    {"DT"}
                  </span>
                </div>
                <div style={css(`display:flex;align-items:center;gap:10px;margin-top:16px;flex-wrap:wrap;font-size:13px`)}>
                  <span style={css(`display:inline-flex;align-items:center;gap:3px;height:24px;padding:0 9px 0 6px;border-radius:999px;background:${vm.sales.sum.netD.bg};color:${vm.sales.sum.netD.c};font-weight:600;font-size:12.5px;font-variant-numeric:tabular-nums`)}>
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:400;font-size:15px;line-height:1`)}>
                      {vm.sales.sum.netD.icon}
                    </span>
                    {vm.sales.sum.netD.txt}
                  </span>
                  <span style={css(`color:var(--ink-3)`)}>
                    {vm.sales.sum.cmp}
                  </span>
                </div>
                <button onClick={vm.toggleDec} style={css(`margin-top:14px;white-space:nowrap;display:inline-flex;align-items:center;gap:4px;font-size:12.5px;font-weight:500;color:var(--accent)`)}>
                  {vm.sales.decLabel}
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1;transform:rotate(${vm.sales.decRot}deg);transition:transform .35s cubic-bezier(.3,1.4,.5,1)`)}>
                    {"expand_more"}
                  </span>
                </button>
              </>
            )}
          </div>
          <div style={css(`flex:${vm.ui.ordFlex};min-width:0;padding:${vm.ui.ordPad};border-left:${vm.ui.ordBL};border-top:${vm.ui.decBT};display:flex;flex-direction:column`)}>
            <div style={css(`font-size:13px;color:var(--ink-2);font-weight:500`)}>
              {"Commandes"}
            </div>
            {vm.loading && (
              <>
                <div style={css(`margin-top:14px;width:56%;height:46px;border-radius:12px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
              </>
            )}
            {vm.ready && (
              <>
                <div style={css(`margin-top:10px;font-family:'Instrument Serif',serif;font-size:${vm.ui.kpiSize}px;line-height:1;letter-spacing:-.015em;font-variant-numeric:tabular-nums`)}>
                  {vm.sales.sum.orders}
                </div>
                <div style={css(`display:flex;align-items:center;gap:8px;margin-top:12px;flex-wrap:wrap;font-size:12.5px`)}>
                  <span style={css(`display:inline-flex;align-items:center;gap:2px;color:${vm.sales.sum.ordD.c};font-weight:600;font-variant-numeric:tabular-nums`)}>
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:400;font-size:15px;line-height:1`)}>
                      {vm.sales.sum.ordD.icon}
                    </span>
                    {vm.sales.sum.ordD.txt}
                  </span>
                  <span style={css(`color:var(--ink-3);white-space:nowrap`)}>
                    {vm.sales.sum.ordPrev}
                  </span>
                </div>
                <div style={css(`margin-top:auto;padding-top:16px;font-size:12.5px;color:var(--ink-3);font-variant-numeric:tabular-nums`)}>
                  {"Ticket moyen "}
                  <span style={css(`color:var(--ink);font-weight:600;margin-left:4px`)}>
                    {vm.sales.sum.aov}
                    {" DT"}
                  </span>
                </div>
              </>
            )}
          </div>
          {vm.sales.showDec && (
            <>
              <div style={css(`animation:rise .45s cubic-bezier(.22,1,.36,1) both;flex:${vm.ui.decFlex};min-width:0;padding:${vm.ui.decPad};border-left:${vm.ui.decBL};border-top:${vm.ui.decBT}`)}>
                <div style={css(`font-size:11px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);padding-bottom:8px`)}>
                  {"Décomposition"}
                </div>
                <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:9px 0;border-top:1px solid var(--line);font-size:13.5px;font-variant-numeric:tabular-nums`)}>
                  <span style={css(`color:var(--ink-2);white-space:nowrap`)}>
                    {"Avant remises"}
                  </span>
                  <span style={css(`display:flex;align-items:baseline;gap:10px`)}>
                    <span style={css(`font-size:12px;font-weight:600;color:${vm.sales.sum.grossD.c}`)}>
                      {vm.sales.sum.grossD.txt}
                    </span>
                    <span style={css(`font-weight:600`)}>
                      {vm.sales.sum.gross}
                    </span>
                  </span>
                </div>
                <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:9px 0;border-top:1px solid var(--line);font-size:13.5px;font-variant-numeric:tabular-nums`)}>
                  <span style={css(`min-width:0`)}>
                    <span style={css(`display:block;color:var(--ink-2);white-space:nowrap`)}>
                      {"Remises"}
                    </span>
                    <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                      {vm.sales.sum.discSub}
                    </span>
                  </span>
                  <span style={css(`font-weight:600;white-space:nowrap`)}>
                    {"− "}
                    {vm.sales.sum.disc}
                  </span>
                </div>
                <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:9px 0;border-top:1px solid var(--line);font-size:13.5px;font-variant-numeric:tabular-nums`)}>
                  <span style={css(`min-width:0`)}>
                    <span style={css(`display:block;color:var(--ink-2);white-space:nowrap`)}>
                      {"Remboursements"}
                    </span>
                    <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                      {vm.sales.sum.refSub}
                    </span>
                  </span>
                  <span style={css(`font-weight:600;white-space:nowrap`)}>
                    {"− "}
                    {vm.sales.sum.ref}
                  </span>
                </div>
                <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:11px 0 0;border-top:1px solid var(--line-2);font-size:14px;font-variant-numeric:tabular-nums`)}>
                  <span style={css(`font-weight:600`)}>
                    {"= Chiffre d’affaires"}
                  </span>
                  <span style={css(`font-weight:700;white-space:nowrap`)}>
                    {vm.sales.sum.netFinal}
                    {" DT"}
                  </span>
                </div>
              </div>
            </>
          )}
        </section>
        <section style={css(`display:flex;flex-direction:column;gap:12px`)}>
          <div style={css(`display:flex;flex-wrap:wrap;gap:10px;align-items:center`)}>
            <div style={css(`display:flex;padding:4px;border-radius:14px;background:var(--bg-2);border:1px solid var(--line);gap:2px;flex:${vm.ui.segFlex};overflow-x:${vm.ui.segOx};max-width:100%`)}>
              {vm.periods.map((pr, i2) => (
                <Fragment key={i2}>
                  <button onClick={pr.pick} style={css(`height:32px;padding:0 15px;border-radius:10px;font-size:13px;font-weight:${pr.fw};white-space:nowrap;background:${pr.bg};color:${pr.color};box-shadow:${pr.shadow};transition:background .25s,color .25s,box-shadow .25s`)}>
                    {pr.label}
                  </button>
                </Fragment>
              ))}
            </div>
            <div data-pop="custom" style={css(`position:relative`)}>
              <button onClick={vm.toggleCustom} style={css(`height:42px;display:flex;align-items:center;gap:8px;padding:0 14px;border-radius:14px;background:${vm.customBtn.bg};border:1px solid ${vm.customBtn.border};color:${vm.customBtn.color};font-size:13px;font-weight:500;white-space:nowrap;transition:background .25s`)}>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                  {"calendar_month"}
                </span>
                {vm.customBtn.label}
                {" "}
              </button>
              <div style={css(`position:absolute;top:calc(100% + 8px);left:0;width:320px;max-width:calc(100vw - 32px);z-index:25;background:var(--pop);border:1px solid var(--line);border-radius:20px;box-shadow:var(--shadow-pop);padding:20px;opacity:${vm.p.custom.op};transform:${vm.p.custom.tf};pointer-events:${vm.p.custom.pe};transform-origin:top left;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1)`)}>
                <div style={css(`font-family:'Instrument Serif',serif;font-size:24px;line-height:1.1`)}>
                  {"Période personnalisée"}
                </div>
                <div style={css(`font-size:12.5px;color:var(--ink-3);margin-top:4px`)}>
                  {"Historique détaillé : 90 derniers jours"}
                </div>
                <div style={css(`display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:16px`)}>
                  <label style={css(`display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--ink-3)`)}>
                    {"Du"}
                    <input type="date" value={vm.cDraftFrom} min="2026-09-01" max="2026-11-30" onChange={vm.setDraftFrom} style={css(`height:40px;border-radius:12px;border:1px solid var(--line-2);background:var(--surface);padding:0 10px;font-size:13px`)} />
                  </label>
                  <label style={css(`display:flex;flex-direction:column;gap:6px;font-size:12px;color:var(--ink-3)`)}>
                    {"Au"}
                    <input type="date" value={vm.cDraftTo} min="2026-09-01" max="2026-11-30" onChange={vm.setDraftTo} style={css(`height:40px;border-radius:12px;border:1px solid var(--line-2);background:var(--surface);padding:0 10px;font-size:13px`)} />
                  </label>
                </div>
                <div style={css(`font-size:12px;color:${vm.customErrColor};margin-top:10px;min-height:16px`)}>
                  {vm.customMsg}
                </div>
                <div style={css(`display:flex;gap:8px;margin-top:10px`)}>
                  <button onClick={vm.closePop} style={css(`flex:1;height:40px;border-radius:12px;border:1px solid var(--line-2);font-size:13px;font-weight:500`)}>
                    {"Annuler"}
                  </button>
                  <button onClick={vm.applyCustom} style={css(`flex:1;height:40px;border-radius:12px;background:var(--solid);color:var(--solid-ink);font-size:13px;font-weight:600;opacity:${vm.customOk}`)}>
                    {"Appliquer"}
                  </button>
                </div>
              </div>
            </div>
            <div style={css(`flex:1`)} />
            <label style={css(`display:flex;align-items:center;width:${vm.ui.searchW};height:42px;border-radius:14px;background:var(--surface);border:1px solid var(--line-2)`)}>
              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1;color:var(--ink-3);margin-left:13px`)}>
                {"search"}
              </span>
              <input value={vm.sales.q} onChange={vm.setQuery} placeholder="N° de commande, ex. LM-1130-0142" aria-label="Rechercher une commande" style={css(`flex:1;min-width:0;height:100%;border:0;outline:0;background:transparent;padding:0 10px;font-size:13.5px`)} />
              {vm.sales.qOn && (
                <>
                  <button onClick={vm.clearQuery} aria-label="Effacer la recherche" style={css(`width:30px;height:30px;margin-right:6px;border-radius:50%;display:grid;place-items:center;color:var(--ink-2)`)} className="dsa-h1">
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                      {"close"}
                    </span>
                  </button>
                </>
              )}
            </label>
            <button onClick={vm.toggleFilters} style={css(`height:42px;display:flex;align-items:center;gap:8px;padding:0 14px;border-radius:14px;background:${vm.sales.fBtn.bg};border:1px solid ${vm.sales.fBtn.bd};font-size:13px;font-weight:500;white-space:nowrap;transition:background .25s,border-color .25s`)}>
              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                {vm.sales.fBtn.ic}
              </span>
              {"Filtres"}
              {vm.sales.fBtn.n && (
                <>
                  <span style={css(`min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:var(--accent);color:var(--accent-ink);font-size:11px;font-weight:600;display:grid;place-items:center`)}>
                    {vm.sales.fBtn.n}
                  </span>
                </>
              )}
            </button>
          </div>
          {vm.sales.showChips && (
            <>
              <div style={css(`display:flex;flex-wrap:wrap;gap:8px;align-items:center;animation:rise .35s cubic-bezier(.22,1,.36,1) both`)}>
                {vm.sales.chips.map((c, i3) => (
                  <Fragment key={i3}>
                    <div data-pop={c.pop} style={css(`position:relative`)}>
                      <div style={css(`height:36px;display:flex;align-items:center;border-radius:999px;border:1px ${c.bs} ${c.bd};background:${c.bg};transition:background .25s,border-color .25s`)}>
                        <button onClick={c.toggle} style={css(`height:100%;display:flex;align-items:center;gap:7px;padding:0 ${c.padR} 0 14px;font-size:13px;white-space:nowrap;cursor:${c.cur}`)}>
                          <span style={css(`color:${c.lc}`)}>
                            {c.label}
                          </span>
                          {c.hasVal && (
                            <>
                              <span style={css(`font-weight:600;color:var(--ink);max-width:190px;overflow:hidden;text-overflow:ellipsis`)}>
                                {c.val}
                              </span>
                            </>
                          )}
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1;color:var(--ink-3);display:${c.chev}`)}>
                            {"expand_more"}
                          </span>
                        </button>
                        {c.clearable && (
                          <>
                            <button onClick={c.clear} aria-label="Retirer le filtre" style={css(`width:26px;height:26px;margin-right:5px;border-radius:50%;display:grid;place-items:center;color:var(--accent)`)} className="dsa-h2">
                              <span style={css(`font-family:'Material Symbols Rounded';font-weight:400;font-size:16px;line-height:1`)}>
                                {"close"}
                              </span>
                            </button>
                          </>
                        )}
                      </div>
                      <div style={css(`position:absolute;top:calc(100% + 8px);left:${c.pl};right:${c.pr};width:300px;max-width:calc(100vw - 32px);z-index:25;background:var(--pop);border:1px solid var(--line);border-radius:18px;box-shadow:var(--shadow-pop);padding:8px;opacity:${c.p.op};transform:${c.p.tf};pointer-events:${c.p.pe};transform-origin:top left;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1)`)}>
                        <div style={css(`padding:10px 12px 8px;font-size:11px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3)`)}>
                          {c.title}
                        </div>
                        <div style={css(`max-height:320px;overflow-y:auto`)}>
                          {c.opts.map((o, i4) => (
                            <Fragment key={i4}>
                              <button onClick={o.pick} style={css(`width:100%;display:flex;align-items:center;gap:12px;padding:10px 12px;border-radius:12px;text-align:left;opacity:${o.op};transition:opacity .2s`)} className="dsa-h1">
                                <span style={css(`width:18px;height:18px;flex:none;border-radius:${o.boxR};border:1.5px solid ${o.boxBd};background:${o.boxBg};display:grid;place-items:center;transition:background .2s,border-color .2s`)}>
                                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:500;font-size:14px;line-height:1;color:var(--accent-ink);opacity:${o.chk};transition:opacity .2s`)}>
                                    {"check"}
                                  </span>
                                </span>
                                <span style={css(`flex:1;min-width:0`)}>
                                  <span style={css(`display:block;font-size:13.5px;font-weight:${o.fw}`)}>
                                    {o.label}
                                  </span>
                                  {o.hasSub && (
                                    <>
                                      <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                                        {o.sub}
                                      </span>
                                    </>
                                  )}
                                </span>
                                <span style={css(`font-size:12px;color:var(--ink-3);font-variant-numeric:tabular-nums`)}>
                                  {o.n}
                                </span>
                              </button>
                            </Fragment>
                          ))}
                        </div>
                        {c.foot && (
                          <>
                            <div style={css(`display:flex;justify-content:flex-end;padding:8px 8px 4px;margin-top:4px;border-top:1px solid var(--line)`)}>
                              <button onClick={c.clear} style={css(`font-size:12.5px;font-weight:500;color:var(--accent);height:30px;padding:0 6px`)}>
                                {"Effacer la sélection"}
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  </Fragment>
                ))}
                {vm.sales.anyFilter && (
                  <>
                    <button onClick={vm.resetFilters} style={css(`height:36px;padding:0 10px;font-size:12.5px;font-weight:500;color:var(--accent);display:flex;align-items:center;gap:6px;animation:rise .3s ease both`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                        {"restart_alt"}
                      </span>
                      {"Réinitialiser"}
                    </button>
                  </>
                )}
              </div>
            </>
          )}
        </section>
        <section ref={vm.tblRef} style={css(`background:var(--surface);border-radius:24px;padding:${vm.ui.tp};min-width:0`)}>
          <div style={css(`display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:12px`)}>
            <div>
              <h2 style={css(`margin:0;font-family:'Instrument Serif',serif;font-weight:400;font-size:27px;line-height:1.1`)}>
                {"Commandes"}
              </h2>
              <div style={css(`font-size:12.5px;color:var(--ink-3);margin-top:5px;font-variant-numeric:tabular-nums`)}>
                {vm.sales.count}
              </div>
            </div>
            <div style={css(`display:flex;align-items:center;gap:16px;flex-wrap:wrap;font-size:12px;color:var(--ink-3)`)}>
              {vm.sales.hasLate && (
                <>
                  <span style={css(`display:flex;align-items:center;gap:5px`)}>
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1;color:var(--warn)`)}>
                      {"history"}
                    </span>
                    {"Arrivée en retard"}
                  </span>
                </>
              )}
              <span style={css(`display:flex;align-items:center;gap:8px`)}>
                <span style={css(`position:relative;width:7px;height:7px;flex:none`)}>
                  <span style={css(`position:absolute;inset:0;border-radius:50%;background:${vm.sales.freshC}`)} />
                  <span style={css(`position:absolute;inset:-4px;border-radius:50%;border:1.5px solid ${vm.sales.freshC};animation:pulse 2.4s ease-out infinite`)} />
                </span>
                {vm.sales.fresh}
              </span>
            </div>
          </div>
          {vm.loading && (
            <>
              <div style={css(`margin-top:22px`)}>
                {vm.sales.skel.map((sk, i5) => (
                  <Fragment key={i5}>
                    <div style={css(`height:60px;border-top:1px solid var(--line);display:flex;align-items:center`)}>
                      <div style={css(`width:${sk.w}%;height:12px;border-radius:6px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                    </div>
                  </Fragment>
                ))}
              </div>
            </>
          )}
          {vm.sales.showTable && (
            <>
              {vm.ui.notMobile && (
                <>
                  <div style={css(`display:grid;grid-template-columns:${vm.ui.sCols};gap:16px;margin-top:22px;padding-bottom:10px`)}>
                    {vm.sales.cols.map((col, i6) => (
                      <Fragment key={i6}>
                        <button onClick={col.sort} style={css(`display:${col.disp};align-items:center;justify-content:${col.jc};gap:3px;font-size:11px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:${col.color};cursor:${col.cur};white-space:nowrap;min-width:0;transition:color .2s`)} className="dsa-h3">
                          {col.label}
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:400;font-size:14px;line-height:1;opacity:${col.arOp};transform:rotate(${col.rot}deg);transition:transform .3s cubic-bezier(.3,1.4,.5,1),opacity .2s`)}>
                            {"arrow_upward"}
                          </span>
                        </button>
                      </Fragment>
                    ))}
                  </div>
                </>
              )}
              <div style={css(`border-top:1px solid var(--line);padding-top:4px;margin-top:${vm.ui.sBodyMt};opacity:${vm.sales.tb.op};transform:translateY(${vm.sales.tb.y}px);transition:${vm.sales.tb.tr}`)}>
                {vm.sales.pending.show && (
                  <>
                    <div style={css(`display:flex;align-items:center;gap:14px;padding:13px 16px;margin:6px 0;border-radius:14px;border:1px dashed var(--line-2);background:repeating-linear-gradient(135deg,transparent 0 7px,var(--hover) 7px 14px)`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1;color:var(--warn)`)}>
                        {"cloud_off"}
                      </span>
                      <span style={css(`flex:1;min-width:0;font-size:13px`)}>
                        <span style={css(`display:block;font-weight:600`)}>
                          {vm.sales.pending.title}
                        </span>
                        <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                          {vm.sales.pending.sub}
                        </span>
                      </span>
                      <span style={css(`font-size:11.5px;font-weight:600;color:var(--warn);white-space:nowrap`)}>
                        {"Pas encore comptées"}
                      </span>
                    </div>
                  </>
                )}
                {vm.ui.notMobile && (
                  <>
                    {vm.sales.rows.map((r, i7) => (
                      <Fragment key={i7}>
                        <button data-testid="sales-row" data-no={r.no} onClick={r.open} style={css(`width:calc(100% + 20px);display:grid;grid-template-columns:${vm.ui.sCols};gap:16px;align-items:center;padding:11px 10px;margin:0 -10px;border-radius:12px;text-align:left;background:${r.bg};transition:background .2s`)} className="dsa-h1">
                          <span style={css(`min-width:0`)}>
                            <span style={css(`display:flex;align-items:center;gap:5px`)}>
                              <span style={css(`font-size:13.5px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap`)}>
                                {r.no}
                              </span>
                              {r.late && (
                                <>
                                  <span title="Arrivée en retard" style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1;color:var(--warn)`)}>
                                    {"history"}
                                  </span>
                                </>
                              )}
                            </span>
                            <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                              {r.spot}
                            </span>
                          </span>
                          <span style={css(`min-width:0`)}>
                            <span style={css(`display:block;font-size:13.5px;font-variant-numeric:tabular-nums`)}>
                              {r.time}
                            </span>
                            <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                              {r.day}
                            </span>
                          </span>
                          <span style={css(`min-width:0`)}>
                            <span style={css(`display:block;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                              {r.c3}
                            </span>
                            <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                              {r.c3sub}
                            </span>
                          </span>
                          <span style={css(`display:${vm.ui.sEmpD};min-width:0`)}>
                            <span style={css(`display:block;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                              {r.emp}
                            </span>
                            <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                              {r.nItems}
                            </span>
                          </span>
                          <span style={css(`min-width:0`)}>
                            <span style={css(`display:flex;align-items:center;gap:6px;font-size:13px;color:var(--ink-2);min-width:0`)}>
                              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1;flex:none`)}>
                                {r.payIcon}
                              </span>
                              <span style={css(`white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                                {r.pay}
                              </span>
                            </span>
                            <span style={css(`display:${r.psD};align-items:center;gap:6px;font-size:12px;color:var(--ink-3);margin-top:3px`)}>
                              <span style={css(`width:6px;height:6px;border-radius:50%;flex:none;background:${r.psC}`)} />
                              {r.ps}
                            </span>
                          </span>
                          <span>
                            <span style={css(`display:inline-flex;align-items:center;height:22px;padding:0 9px;border-radius:999px;font-size:11.5px;font-weight:600;background:${r.stBg};color:${r.stC};white-space:nowrap`)}>
                              {r.st}
                            </span>
                          </span>
                          <span style={css(`text-align:right;min-width:0`)}>
                            <span style={css(`display:block;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;color:${r.amtC};text-decoration:${r.amtDeco}`)}>
                              {r.amount}
                            </span>
                            <span style={css(`display:block;font-size:12px;color:${r.subC};margin-top:2px;white-space:nowrap;font-variant-numeric:tabular-nums`)}>
                              {r.amtSub}
                            </span>
                          </span>
                        </button>
                      </Fragment>
                    ))}
                  </>
                )}
                {vm.ui.mobile && (
                  <>
                    {vm.sales.rows.map((r, i8) => (
                      <Fragment key={i8}>
                        <button data-testid="sales-row" data-no={r.no} onClick={r.open} style={css(`width:100%;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px 12px;align-items:center;padding:13px 2px;border-bottom:1px solid var(--line);text-align:left;background:${r.bg}`)}>
                          <span style={css(`display:flex;align-items:center;gap:5px;min-width:0`)}>
                            <span style={css(`font-size:14px;font-weight:600;font-variant-numeric:tabular-nums`)}>
                              {r.no}
                            </span>
                            {r.late && (
                              <>
                                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1;color:var(--warn)`)}>
                                  {"history"}
                                </span>
                              </>
                            )}
                          </span>
                          <span style={css(`text-align:right;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;color:${r.amtC};text-decoration:${r.amtDeco}`)}>
                            {r.amount}
                          </span>
                          <span style={css(`font-size:12px;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                            {r.time}
                            {" · "}
                            {r.c3}
                            {" · "}
                            {r.pay}
                          </span>
                          <span style={css(`justify-self:end;display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:999px;font-size:11px;font-weight:600;background:${r.stBg};color:${r.stC};white-space:nowrap`)}>
                            {r.st}
                          </span>
                        </button>
                      </Fragment>
                    ))}
                  </>
                )}
              </div>
              <div style={css(`display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;margin-top:14px;padding-top:16px;border-top:1px solid var(--line)`)}>
                <span style={css(`font-size:12.5px;color:var(--ink-3);font-variant-numeric:tabular-nums`)}>
                  {vm.sales.pageInfo}
                </span>
                <div style={css(`display:flex;align-items:center;gap:14px;flex-wrap:wrap`)}>
                  <div style={css(`display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--ink-3)`)}>
                    {"Par page "}
                    <div style={css(`display:flex;padding:3px;border-radius:11px;background:var(--bg-2);border:1px solid var(--line);gap:2px`)}>
                      {vm.sales.sizes.map((z, i9) => (
                        <Fragment key={i9}>
                          <button onClick={z.pick} style={css(`height:26px;padding:0 10px;border-radius:8px;font-size:12.5px;font-weight:${z.fw};background:${z.bg};color:${z.color};box-shadow:${z.shadow};transition:background .2s,color .2s`)}>
                            {z.label}
                          </button>
                        </Fragment>
                      ))}
                    </div>
                  </div>
                  <div style={css(`display:flex;align-items:center;gap:4px`)}>
                    <button onClick={vm.sales.prev} aria-label="Page précédente" style={css(`width:34px;height:34px;border-radius:10px;display:grid;place-items:center;opacity:${vm.sales.prevOp}`)} className="dsa-h1">
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1`)}>
                        {"chevron_left"}
                      </span>
                    </button>
                    {vm.sales.pages.map((pg, i10) => (
                      <Fragment key={i10}>
                        <button onClick={pg.go} style={css(`min-width:34px;height:34px;padding:0 6px;border-radius:10px;font-size:13px;font-weight:${pg.fw};background:${pg.bg};color:${pg.c};cursor:${pg.cur};font-variant-numeric:tabular-nums;transition:background .2s,color .2s`)}>
                          {pg.label}
                        </button>
                      </Fragment>
                    ))}
                    <button onClick={vm.sales.next} aria-label="Page suivante" style={css(`width:34px;height:34px;border-radius:10px;display:grid;place-items:center;opacity:${vm.sales.nextOp}`)} className="dsa-h1">
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1`)}>
                        {"chevron_right"}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
          {vm.sales.state.show && (
            <>
              <div style={css(`min-height:340px;margin-top:22px;border-radius:18px;border:1px dashed var(--line-2);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:28px;gap:10px;animation:rise .45s ease both`)}>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:30px;line-height:1;color:var(--ink-3)`)}>
                  {vm.sales.state.icon}
                </span>
                <div style={css(`font-family:'Instrument Serif',serif;font-size:28px;line-height:1.1`)}>
                  {vm.sales.state.title}
                </div>
                <p style={css(`margin:0;max-width:420px;font-size:13.5px;line-height:1.55;color:var(--ink-2);text-wrap:pretty`)}>
                  {vm.sales.state.body}
                </p>
                <button onClick={vm.sales.state.run} style={css(`margin-top:8px;height:38px;padding:0 18px;border-radius:999px;background:var(--solid);color:var(--solid-ink);font-size:13px;font-weight:600`)}>
                  {vm.sales.state.cta}
                </button>
              </div>
            </>
          )}
        </section>
        <div style={css(`display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:4px 2px 8px;font-size:12px;color:var(--ink-3)`)}>
          <span>
            {"Montants en dinars (DT), tels qu’encaissés. Les ventes passées ne peuvent pas être modifiées."}
          </span>
          <span>
            {vm.footNote}
          </span>
        </div>
      </div>
      <div onClick={vm.closeOrder} style={css(`position:fixed;inset:0;z-index:82;background:rgba(20,16,12,.34);opacity:${vm.od.op};pointer-events:${vm.od.pe};transition:opacity .4s`)} />
      <aside data-testid="order-drawer" data-open={vm.od.op} style={css(`position:fixed;top:0;right:0;bottom:0;z-index:92;width:${vm.ui.odW};background:var(--surface-2);box-shadow:var(--shadow-pop);transform:${vm.od.tf};transition:transform .6s cubic-bezier(.22,1,.36,1);display:flex;flex-direction:column`)}>
        <div style={css(`display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px 14px 28px;border-bottom:1px solid var(--line)`)}>
          <span style={css(`display:flex;align-items:center;gap:8px;font-size:12px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);white-space:nowrap`)}>
            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1`)}>
              {"lock"}
            </span>
            {"Commande · lecture seule"}
          </span>
          <div style={css(`display:flex;align-items:center;gap:2px`)}>
            <span style={css(`font-size:12px;color:var(--ink-3);font-variant-numeric:tabular-nums;margin-right:6px;white-space:nowrap`)}>
              {vm.od.pos}
            </span>
            <button onClick={vm.oPrev} aria-label="Commande précédente" title="Précédente (↑)" style={css(`width:36px;height:36px;border-radius:50%;display:grid;place-items:center;opacity:${vm.od.prevOp}`)} className="dsa-h1">
              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:21px;line-height:1`)}>
                {"keyboard_arrow_up"}
              </span>
            </button>
            <button onClick={vm.oNext} aria-label="Commande suivante" title="Suivante (↓)" style={css(`width:36px;height:36px;border-radius:50%;display:grid;place-items:center;opacity:${vm.od.nextOp}`)} className="dsa-h1">
              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:21px;line-height:1`)}>
                {"keyboard_arrow_down"}
              </span>
            </button>
            <button onClick={vm.closeOrder} aria-label="Fermer" style={css(`width:36px;height:36px;border-radius:50%;display:grid;place-items:center`)} className="dsa-h1">
              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1`)}>
                {"close"}
              </span>
            </button>
          </div>
        </div>
        <div style={css(`flex:1;overflow-y:auto`)}>
          {vm.od.has && (
            <>
              <div style={css(`padding:${vm.ui.odPad};opacity:${vm.od.fxOp};transform:translateY(${vm.od.fxY}px);transition:${vm.od.fxTr}`)}>
                <div style={css(`display:flex;align-items:center;gap:10px;flex-wrap:wrap;animation:rise .5s cubic-bezier(.22,1,.36,1) .08s both`)}>
                  <span style={css(`display:inline-flex;align-items:center;height:24px;padding:0 10px;border-radius:999px;font-size:12px;font-weight:600;background:${vm.od.stBg};color:${vm.od.stC}`)}>
                    {vm.od.st}
                  </span>
                  <span style={css(`display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--ink-2)`)}>
                    <span style={css(`width:7px;height:7px;border-radius:50%;background:${vm.od.psC}`)} />
                    {vm.od.ps}
                  </span>
                  {vm.od.late && (
                    <>
                      <span style={css(`display:inline-flex;align-items:center;gap:4px;height:24px;padding:0 10px;border-radius:999px;font-size:12px;font-weight:600;background:var(--warn-soft);color:var(--warn)`)}>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:400;font-size:14px;line-height:1`)}>
                          {"history"}
                        </span>
                        {"Arrivée en retard"}
                      </span>
                    </>
                  )}
                </div>
                <h3 style={css(`margin:14px 0 0;font-family:'Instrument Serif',serif;font-weight:400;font-size:40px;line-height:1;letter-spacing:-.01em;font-variant-numeric:tabular-nums;animation:rise .5s cubic-bezier(.22,1,.36,1) .12s both`)}>
                  {vm.od.no}
                </h3>
                <div style={css(`font-size:13px;color:var(--ink-3);margin-top:8px;animation:rise .5s cubic-bezier(.22,1,.36,1) .14s both`)}>
                  {vm.od.when}
                </div>
                <div style={css(`display:grid;grid-template-columns:${vm.ui.odCols};gap:16px 20px;margin-top:22px;padding:18px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line);animation:rise .5s cubic-bezier(.22,1,.36,1) .18s both`)}>
                  {vm.od.meta.map((m, i11) => (
                    <Fragment key={i11}>
                      <div style={css(`min-width:0`)}>
                        <div style={css(`font-size:11.5px;color:var(--ink-3)`)}>
                          {m.k}
                        </div>
                        <div style={css(`font-size:13.5px;font-weight:500;margin-top:3px`)}>
                          {m.v}
                        </div>
                      </div>
                    </Fragment>
                  ))}
                </div>
                <div style={css(`display:flex;padding:4px;border-radius:14px;background:var(--bg-2);border:1px solid var(--line);gap:2px;margin-top:22px;animation:rise .5s cubic-bezier(.22,1,.36,1) .22s both`)}>
                  {vm.od.tabs.map((tb, i12) => (
                    <Fragment key={i12}>
                      <button onClick={tb.pick} style={css(`flex:1;height:34px;border-radius:10px;font-size:13px;font-weight:${tb.fw};background:${tb.bg};color:${tb.color};box-shadow:${tb.shadow};transition:background .25s,color .25s,box-shadow .25s`)}>
                        {tb.label}
                      </button>
                    </Fragment>
                  ))}
                </div>
                {vm.od.tDetail && (
                  <>
                    <div style={css(`animation:rise .45s cubic-bezier(.22,1,.36,1) .05s both`)}>
                      <div style={css(`font-size:11px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);margin-top:26px`)}>
                        {"Articles"}
                      </div>
                      <div style={css(`margin-top:6px`)}>
                        {vm.od.items.map((i, i13) => (
                          <Fragment key={i13}>
                            <div style={css(`display:flex;align-items:flex-start;gap:14px;padding:12px 0;border-bottom:1px solid var(--line)`)}>
                              <span style={css(`width:30px;height:30px;border-radius:9px;flex:none;background:var(--hover);display:grid;place-items:center;font-size:13px;font-weight:600;font-variant-numeric:tabular-nums`)}>
                                {i.q}
                              </span>
                              <span style={css(`flex:1;min-width:0`)}>
                                <span style={css(`display:block;font-size:14px;font-weight:500`)}>
                                  {i.n}
                                </span>
                                <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                                  {i.sub}
                                </span>
                                {i.hasMod && (
                                  <>
                                    <span style={css(`display:block;font-size:12px;color:var(--accent);margin-top:3px`)}>
                                      {i.mod}
                                    </span>
                                  </>
                                )}
                              </span>
                              <span style={css(`text-align:right`)}>
                                <span style={css(`display:block;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums`)}>
                                  {i.line}
                                </span>
                                {i.hasTag && (
                                  <>
                                    <span style={css(`display:block;font-size:11.5px;color:var(--neg);margin-top:3px`)}>
                                      {i.tag}
                                    </span>
                                  </>
                                )}
                              </span>
                            </div>
                          </Fragment>
                        ))}
                      </div>
                      <div style={css(`margin-top:14px;display:flex;flex-direction:column;gap:8px`)}>
                        {vm.od.totals.map((tt, i14) => (
                          <Fragment key={i14}>
                            <div style={css(`display:flex;justify-content:space-between;gap:12px;font-size:13px;color:var(--ink-2)`)}>
                              <span>
                                {tt.k}
                              </span>
                              <span style={css(`font-variant-numeric:tabular-nums`)}>
                                {tt.v}
                              </span>
                            </div>
                          </Fragment>
                        ))}
                      </div>
                      <div style={css(`display:flex;justify-content:space-between;align-items:baseline;margin-top:14px;padding-top:14px;border-top:1px solid var(--line-2)`)}>
                        <span style={css(`font-size:14px;font-weight:600`)}>
                          {vm.od.totalK}
                        </span>
                        <span style={css(`font-family:'Instrument Serif',serif;font-size:38px;line-height:1;font-variant-numeric:tabular-nums;text-decoration:${vm.od.totalDeco}`)}>
                          {vm.od.total}
                          {" "}
                          <span style={css(`font-family:'Geist',sans-serif;font-size:13px;font-weight:600;color:var(--ink-2)`)}>
                            {"DT"}
                          </span>
                        </span>
                      </div>
                      <div style={css(`font-size:11px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);margin-top:28px`)}>
                        {"Paiements"}
                      </div>
                      <div style={css(`margin-top:6px`)}>
                        {vm.od.pays.map((py, i15) => (
                          <Fragment key={i15}>
                            <div style={css(`display:flex;align-items:center;gap:14px;padding:12px 0;border-bottom:1px solid var(--line)`)}>
                              <span style={css(`width:36px;height:36px;border-radius:11px;flex:none;display:grid;place-items:center;background:var(--hover);color:var(--ink-2)`)}>
                                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1`)}>
                                  {py.icon}
                                </span>
                              </span>
                              <span style={css(`flex:1;min-width:0`)}>
                                <span style={css(`display:block;font-size:14px;font-weight:500`)}>
                                  {py.name}
                                </span>
                                <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                                  {py.d1}
                                </span>
                                <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:1px`)}>
                                  {py.d2}
                                </span>
                              </span>
                              <span style={css(`font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap`)}>
                                {py.amt}
                              </span>
                            </div>
                          </Fragment>
                        ))}
                        {vm.od.noPay && (
                          <>
                            <div style={css(`margin-top:6px;padding:14px 16px;border-radius:14px;border:1px dashed var(--line-2);font-size:13px;color:var(--ink-2)`)}>
                              {vm.od.payEmpty}
                            </div>
                          </>
                        )}
                      </div>
                      <div style={css(`display:flex;gap:12px;align-items:flex-start;margin-top:22px;padding:14px 16px;border-radius:14px;background:var(--hover);font-size:12.5px;line-height:1.5;color:var(--ink-2)`)}>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:${vm.od.syncC}`)}>
                          {vm.od.syncIcon}
                        </span>
                        <span>
                          {vm.od.syncText}
                        </span>
                      </div>
                      <div style={css(`display:flex;gap:12px;align-items:flex-start;margin-top:10px;padding:14px 16px;border-radius:14px;border:1px solid var(--line);font-size:12.5px;line-height:1.5;color:var(--ink-3)`)}>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                          {"lock"}
                        </span>
                        <span>
                          {vm.od.note}
                        </span>
                      </div>
                    </div>
                  </>
                )}
                {vm.od.tHist && (
                  <>
                    <div style={css(`margin-top:26px`)}>
                      {vm.od.hist.map((hs, i16) => (
                        <Fragment key={i16}>
                          <div style={css(`display:grid;grid-template-columns:42px 32px minmax(0,1fr);gap:0 12px;animation:rise .45s cubic-bezier(.22,1,.36,1) both`)}>
                            <span style={css(`font-size:12px;color:var(--ink-3);font-variant-numeric:tabular-nums;padding-top:8px`)}>
                              {hs.time}
                            </span>
                            <span style={css(`position:relative;display:flex;justify-content:center`)}>
                              <span style={css(`position:relative;z-index:1;width:32px;height:32px;border-radius:50%;display:grid;place-items:center;background:${hs.tint};color:${hs.c}`)}>
                                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1`)}>
                                  {hs.icon}
                                </span>
                              </span>
                              <span style={css(`position:absolute;top:36px;bottom:4px;left:50%;width:1px;background:var(--line-2);opacity:${hs.line}`)} />
                            </span>
                            <span style={css(`padding:6px 0 24px;min-width:0`)}>
                              <span style={css(`display:block;font-size:13.5px;font-weight:600`)}>
                                {hs.title}
                              </span>
                              <span style={css(`display:block;font-size:12.5px;color:var(--ink-3);margin-top:3px;line-height:1.45`)}>
                                {hs.sub}
                              </span>
                            </span>
                          </div>
                        </Fragment>
                      ))}
                    </div>
                  </>
                )}
                {vm.od.tReceipt && (
                  <>
                    <div style={css(`margin-top:26px;display:flex;justify-content:center;animation:rise .5s cubic-bezier(.22,1,.36,1) both`)}>
                      <div style={css(`width:100%;max-width:330px;background:#FFFDF8;color:#2A2520;border-radius:6px;padding:26px 22px 30px;box-shadow:0 1px 2px rgba(0,0,0,.08),0 0 0 1px rgba(42,37,32,.06),0 18px 40px -16px rgba(34,30,26,.35);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums`)}>
                        {vm.od.receipt.map((rw, i17) => (
                          <Fragment key={i17}>
                            <div style={css(`display:flex;justify-content:${rw.jc};gap:12px;font-size:${rw.fs};font-weight:${rw.fw};line-height:1.6;padding-left:${rw.pl};border-top:${rw.bt};padding-top:${rw.pt};margin-top:${rw.mt};opacity:${rw.op};text-align:${rw.ta}`)}>
                              <span>
                                {rw.l}
                              </span>
                              <span style={css(`white-space:nowrap`)}>
                                {rw.r}
                              </span>
                            </div>
                          </Fragment>
                        ))}
                      </div>
                    </div>
                  </>
                )}
                {vm.od.tLocked && (
                  <>
                    <div style={css(`margin-top:26px;min-height:260px;border-radius:18px;border:1px dashed var(--line-2);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:10px;padding:28px;animation:rise .45s ease both`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:28px;line-height:1;color:var(--ink-3)`)}>
                        {"lock"}
                      </span>
                      <div style={css(`font-family:'Instrument Serif',serif;font-size:26px;line-height:1.1`)}>
                        {"Reçu non disponible"}
                      </div>
                      <p style={css(`margin:0;max-width:340px;font-size:13.5px;line-height:1.55;color:var(--ink-2)`)}>
                        {"L’aperçu du reçu affiche des montants réservés au propriétaire et au gérant."}
                      </p>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
        <div style={css(`padding:16px 28px 20px;border-top:1px solid var(--line);display:flex;gap:10px`)}>
          {vm.od.actions.map((ac, i18) => (
            <Fragment key={i18}>
              <button onClick={ac.run} style={css(`flex:1;height:46px;border-radius:14px;background:${ac.bg};color:${ac.color};border:1px solid ${ac.border};font-size:13.5px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:8px;white-space:nowrap`)}>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                  {ac.icon}
                </span>
                {ac.label}
                {" "}
              </button>
            </Fragment>
          ))}
        </div>
      </aside>
    </div>
  );
}
