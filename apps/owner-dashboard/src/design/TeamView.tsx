// Phase 2.4H: source = the approved Owner Dashboard design (Équipe section and member drawer), extracted to team.design.html; phone field removed (not stored); name shown for till staff, e-mail for dashboard accounts; the role preview lists the member’s real rights.
// GENERATED from the approved design export by scripts/design-to-jsx.mjs: do not edit by hand.
// Structure, inline styles and pseudo-states are the design's own; behaviour lives in the view model.
import { Fragment } from 'react';
import { css } from '../lib/css';
import type { TeamVM } from './teamVm';

export const TeamViewCss = `.dte-h0:hover { border-color:var(--line-2) !important; }
.dte-h1:hover { background:var(--hover) !important; }
.dte-h2:hover { border-color:var(--ink-3) !important; }
.dte-f3:focus { border-color:var(--accent) !important; box-shadow:0 0 0 3px var(--accent-soft) !important; border:1px solid {{ md.nameBd }} !important; opacity:{{ md.roOp }} !important; }
.dte-f4:focus { border-color:var(--accent) !important; box-shadow:0 0 0 3px var(--accent-soft) !important; border:1px solid {{ md.emailBd }} !important; opacity:{{ md.roOp }} !important; }
.dte-h5:hover { border-color:{{ md.actC }} !important; }`;

export function TeamView({ vm }: { vm: TeamVM }) {
  return (
    <div style={css(`display:contents`)}>
      <div style={css(`display:flex;flex-direction:column;gap:${vm.ui.gap}px;animation:rise .5s cubic-bezier(.22,1,.36,1) both`)}>
        <section style={css(`display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:20px`)}>
          <div style={css(`min-width:0;flex:1 1 420px`)}>
            <div style={css(`font-size:12px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3)`)}>
              {vm.tm.eyebrow}
            </div>
            <h1 style={css(`margin:12px 0 0;font-family:'Instrument Serif',serif;font-weight:400;font-size:${vm.ui.h1}px;line-height:1;letter-spacing:-.015em`)}>
              {"Votre "}
              <em style={css(`font-style:italic`)}>
                {"équipe"}
              </em>
            </h1>
            <p style={css(`margin:14px 0 0;max-width:640px;font-size:15px;line-height:1.55;color:var(--ink-2);text-wrap:pretty`)}>
              {vm.tm.sub}
            </p>
          </div>
          <div style={css(`display:flex;align-items:center;gap:8px;flex-wrap:wrap`)}>
            <div data-pop="role" style={css(`position:relative`)}>
              <button onClick={vm.toggleRole} style={css(`height:42px;display:flex;align-items:center;gap:8px;padding:0 14px;border-radius:14px;background:var(--surface);border:1px solid var(--line);font-size:13px;white-space:nowrap`)} className="dte-h0">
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
                    <button onClick={r.pick} style={css(`width:100%;display:flex;gap:12px;align-items:flex-start;padding:12px;border-radius:14px;text-align:left;background:${r.bg}`)} className="dte-h1">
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
            {vm.tm.canAct && (
              <>
                <button data-testid="team-invite" onClick={vm.tm.invite} style={css(`height:42px;display:flex;align-items:center;gap:8px;padding:0 14px;border-radius:14px;background:var(--surface);border:1px solid var(--line-2);font-size:13px;font-weight:500;white-space:nowrap;opacity:${vm.tm.invOp}`)} className="dte-h2">
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--ink-2)`)}>
                    {vm.tm.invIcon}
                  </span>
                  {"Inviter au tableau de bord"}
                </button>
                <button data-testid="team-add" onClick={vm.tm.add} style={css(`height:42px;display:flex;align-items:center;gap:8px;padding:0 16px;border-radius:14px;background:var(--solid);color:var(--solid-ink);font-size:13px;font-weight:600;white-space:nowrap`)}>
                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                    {"person_add"}
                  </span>
                  {"Ajouter un employé"}
                </button>
              </>
            )}
          </div>
        </section>
        {vm.tm.preview && (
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
                {vm.tm.previewTxt}
              </span>
              <button onClick={vm.sales.exitPreview} style={css(`white-space:nowrap;flex:none;height:32px;padding:0 14px;border-radius:999px;background:var(--solid);color:var(--solid-ink);font-size:12.5px;font-weight:600`)}>
                {"Quitter l’aperçu"}
              </button>
            </div>
          </>
        )}
        {vm.tm.pend.show && (
          <>
            <div style={css(`display:flex;align-items:center;gap:14px;padding:12px 16px;border-radius:16px;border:1px dashed var(--line-2);font-size:13px;color:var(--ink-2);flex-wrap:wrap;animation:rise .5s ease both`)}>
              <span style={css(`width:30px;height:16px;border-radius:4px;flex:none;background:repeating-linear-gradient(135deg,var(--warn) 0 2px,transparent 2px 5px)`)} />
              <span style={css(`flex:1;min-width:220px;line-height:1.5`)}>
                <span style={css(`font-weight:600;color:var(--ink)`)}>
                  {vm.tm.pend.title}
                </span>
                {" "}
                {vm.tm.pend.body}
                <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:3px`)}>
                  {vm.tm.pend.items}
                </span>
              </span>
              <button onClick={vm.tm.pend.open} style={css(`white-space:nowrap;height:32px;padding:0 14px;border-radius:999px;border:1px solid var(--line-2);font-size:12.5px;font-weight:500`)} className="dte-h1">
                {"Voir la caisse"}
              </button>
            </div>
          </>
        )}
        {vm.tm.locked && (
          <>
            <section style={css(`background:var(--surface);border-radius:24px;padding:${vm.ui.tp}`)}>
              <div style={css(`min-height:300px;border-radius:18px;border:1px dashed var(--line-2);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:28px;gap:10px`)}>
                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:30px;line-height:1;color:var(--ink-3)`)}>
                  {"lock"}
                </span>
                <div style={css(`font-family:'Instrument Serif',serif;font-size:28px;line-height:1.1`)}>
                  {"Accès réservé"}
                </div>
                <p style={css(`margin:0;max-width:420px;font-size:13.5px;line-height:1.55;color:var(--ink-2)`)}>
                  {"La gestion de l’équipe est réservée au propriétaire, aux administrateurs et aux managers."}
                </p>
              </div>
            </section>
          </>
        )}
        {vm.tm.open && (
          <>
            <div style={css(`display:flex;padding:4px;border-radius:14px;background:var(--bg-2);border:1px solid var(--line);gap:2px;align-self:flex-start;max-width:100%;overflow-x:auto`)}>
              {vm.tm.tabs.map((tb, i1) => (
                <Fragment key={i1}>
                  <button onClick={tb.pick} style={css(`height:36px;padding:0 16px;border-radius:10px;font-size:13px;white-space:nowrap;background:${tb.bg};color:${tb.color};box-shadow:${tb.shadow};font-weight:${tb.fw};transition:background .25s,color .25s,box-shadow .25s`)}>
                    {tb.label}
                  </button>
                </Fragment>
              ))}
            </div>
            {vm.tm.tMembers && (
              <>
                <section style={css(`display:flex;flex-direction:column;gap:12px`)}>
                  <div style={css(`display:flex;flex-wrap:wrap;gap:10px;align-items:center`)}>
                    <label style={css(`display:flex;align-items:center;flex:${vm.ui.prSearchFlex};height:42px;border-radius:14px;background:var(--surface);border:1px solid var(--line-2)`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1;color:var(--ink-3);margin-left:13px`)}>
                        {"search"}
                      </span>
                      <input value={vm.tm.q} onChange={vm.tm.setQ} placeholder="Nom, téléphone ou e-mail" aria-label="Rechercher un membre" style={css(`flex:1;min-width:0;height:100%;border:0;outline:0;background:transparent;padding:0 10px;font-size:13.5px`)} />
                      {vm.tm.qOn && (
                        <>
                          <button onClick={vm.tm.clearQ} aria-label="Effacer" style={css(`width:30px;height:30px;margin-right:6px;border-radius:50%;display:grid;place-items:center;color:var(--ink-2)`)} className="dte-h1">
                            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                              {"close"}
                            </span>
                          </button>
                        </>
                      )}
                    </label>
                    <div data-pop="tm-st" style={css(`position:relative`)}>
                      <button onClick={vm.tm.toggleSt} style={css(`height:42px;display:flex;align-items:center;gap:8px;padding:0 14px;border-radius:14px;background:${vm.tm.stBtn.bg};border:1px solid ${vm.tm.stBtn.bd};font-size:13px;white-space:nowrap;transition:background .2s`)}>
                        <span style={css(`color:var(--ink-3)`)}>
                          {"Statut"}
                        </span>
                        <span style={css(`font-weight:600`)}>
                          {vm.tm.stBtn.label}
                        </span>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1;color:var(--ink-3)`)}>
                          {"expand_more"}
                        </span>
                      </button>
                      <div style={css(`position:absolute;top:calc(100% + 8px);left:0;width:250px;z-index:25;background:var(--pop);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow-pop);padding:6px;transition:opacity .2s ease,transform .3s cubic-bezier(.2,.9,.3,1);opacity:${vm.tm.stPop.op};transform:${vm.tm.stPop.tf};pointer-events:${vm.tm.stPop.pe};transform-origin:top left`)}>
                        {vm.tm.stOpts.map((co, i2) => (
                          <Fragment key={i2}>
                            <button onClick={co.pick} style={css(`width:100%;height:40px;display:flex;align-items:center;gap:10px;padding:0 12px;border-radius:10px;text-align:left;font-size:13.5px;background:${co.bg}`)} className="dte-h1">
                              <span style={css(`width:7px;height:7px;border-radius:50%;flex:none;background:${co.c}`)} />
                              <span style={css(`flex:1`)}>
                                {co.name}
                              </span>
                              <span style={css(`font-size:12px;color:var(--ink-3)`)}>
                                {co.n}
                              </span>
                              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1;color:var(--accent);opacity:${co.check}`)}>
                                {"check"}
                              </span>
                            </button>
                          </Fragment>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div style={css(`display:flex;flex-wrap:${vm.ui.prChipWrap};gap:6px;overflow-x:${vm.ui.prChipOx};margin:0 -2px;padding:2px`)}>
                    {vm.tm.chips.map((f, i3) => (
                      <Fragment key={i3}>
                        <button onClick={f.pick} style={css(`flex:none;height:32px;padding:0 13px;border-radius:999px;font-size:12.5px;font-weight:500;background:${f.bg};color:${f.color};border:1px solid ${f.border};display:flex;gap:6px;align-items:center;white-space:nowrap;transition:background .2s,color .2s,border-color .2s`)}>
                          {f.label}
                          <span style={css(`opacity:.6;font-variant-numeric:tabular-nums`)}>
                            {f.n}
                          </span>
                        </button>
                      </Fragment>
                    ))}
                  </div>
                </section>
                <section style={css(`background:var(--surface);border-radius:24px;padding:${vm.ui.tp};min-width:0`)}>
                  {vm.loading && (
                    <>
                      {vm.sales.skel.map((sk2, i4) => (
                        <Fragment key={i4}>
                          <div style={css(`height:64px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:14px`)}>
                            <div style={css(`width:40px;height:40px;border-radius:50%;flex:none;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                            <div style={css(`width:${sk2.w}%;height:12px;border-radius:6px;background:linear-gradient(90deg,var(--sk) 0%,var(--sk-2) 50%,var(--sk) 100%);background-size:200% 100%;animation:shimmer 1.3s linear infinite`)} />
                          </div>
                        </Fragment>
                      ))}
                    </>
                  )}
                  {vm.tm.showList && (
                    <>
                      {vm.ui.notMobile && (
                        <>
                          <div style={css(`display:grid;grid-template-columns:${vm.ui.tmCols};gap:16px;padding:0 0 10px;font-size:11px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-3)`)}>
                            <span />
                            <span>
                              {"Personne"}
                            </span>
                            <span>
                              {"Rôle"}
                            </span>
                            <span style={css(`display:${vm.ui.tmBrD}`)}>
                              {"Établissement"}
                            </span>
                            <span style={css(`display:${vm.ui.tmAccD}`)}>
                              {"Accès"}
                            </span>
                            <span>
                              {"Statut"}
                            </span>
                          </div>
                        </>
                      )}
                      <div style={css(`border-top:1px solid var(--line);opacity:${vm.sales.tb.op};transform:translateY(${vm.sales.tb.y}px);transition:${vm.sales.tb.tr}`)}>
                        {vm.tm.rows.map((r, i5) => (
                          <Fragment key={i5}>
                            <button data-testid="team-row" data-name={r.name} onClick={r.open} style={css(`width:calc(100% + 20px);display:grid;grid-template-columns:${vm.ui.tmCols};gap:16px;align-items:center;padding:10px;margin:0 -10px;border-radius:12px;text-align:left;border-bottom:1px solid var(--line);opacity:${r.op};transition:background .2s,opacity .3s`)} className="dte-h1">
                              <span style={css(`width:40px;height:40px;border-radius:50%;background:${r.avBg};color:${r.avC};display:grid;place-items:center;font-size:13px;font-weight:600;letter-spacing:.02em`)}>
                                {r.ini}
                              </span>
                              <span style={css(`min-width:0`)}>
                                <span style={css(`display:flex;align-items:center;gap:6px;min-width:0`)}>
                                  <span style={css(`font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                                    {r.name}
                                  </span>
                                  {r.me && (
                                    <>
                                      <span style={css(`font-size:11px;font-weight:600;color:var(--accent);background:var(--accent-soft);padding:2px 7px;border-radius:6px;flex:none`)}>
                                        {"Vous"}
                                      </span>
                                    </>
                                  )}
                                  {r.pend && (
                                    <>
                                      <span title={r.pendT} style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1;color:var(--warn);flex:none`)}>
                                        {"cloud_off"}
                                      </span>
                                    </>
                                  )}
                                </span>
                                <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                                  {r.sub}
                                </span>
                              </span>
                              {vm.ui.notMobile && (
                                <>
                                  <span style={css(`min-width:0`)}>
                                    <span style={css(`display:block;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                                      {r.role}
                                    </span>
                                    <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                                      {r.role2}
                                    </span>
                                  </span>
                                </>
                              )}
                              <span style={css(`display:${vm.ui.tmBrD};font-size:13px;color:var(--ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0`)}>
                                {r.br}
                              </span>
                              <span style={css(`display:${vm.ui.tmAccD};gap:6px;flex-wrap:wrap`)}>
                                {r.tags.map((g, i6) => (
                                  <Fragment key={i6}>
                                    <span style={css(`display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 8px;border-radius:7px;background:var(--hover);font-size:11.5px;font-weight:500;color:var(--ink-2);white-space:nowrap`)}>
                                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:14px;line-height:1`)}>
                                        {g.icon}
                                      </span>
                                      {g.label}
                                    </span>
                                  </Fragment>
                                ))}
                              </span>
                              <span style={css(`display:flex;align-items:center;gap:7px;font-size:12.5px;color:${r.stC};white-space:nowrap;justify-content:${vm.ui.tmStJ}`)}>
                                <span style={css(`width:7px;height:7px;border-radius:50%;flex:none;background:${r.stC}`)} />
                                <span style={css(`display:${vm.ui.tmStLbl}`)}>
                                  {r.st}
                                </span>
                              </span>
                            </button>
                          </Fragment>
                        ))}
                      </div>
                    </>
                  )}
                  {vm.tm.state.show && (
                    <>
                      <div style={css(`min-height:300px;border-radius:18px;border:1px dashed var(--line-2);display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:28px;gap:10px;animation:rise .45s ease both`)}>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:30px;line-height:1;color:var(--ink-3)`)}>
                          {vm.tm.state.icon}
                        </span>
                        <div style={css(`font-family:'Instrument Serif',serif;font-size:28px;line-height:1.1`)}>
                          {vm.tm.state.title}
                        </div>
                        <p style={css(`margin:0;max-width:440px;font-size:13.5px;line-height:1.55;color:var(--ink-2);text-wrap:pretty`)}>
                          {vm.tm.state.body}
                        </p>
                        {vm.tm.state.hasCta && (
                          <>
                            <button onClick={vm.tm.state.run} style={css(`margin-top:8px;height:38px;padding:0 18px;border-radius:999px;background:var(--solid);color:var(--solid-ink);font-size:13px;font-weight:600`)}>
                              {vm.tm.state.cta}
                            </button>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </section>
              </>
            )}
            {vm.tm.tRoles && (
              <>
                <section style={css(`background:var(--surface);border-radius:24px;padding:${vm.ui.tp};min-width:0;animation:rise .45s cubic-bezier(.22,1,.36,1) both`)}>
                  <div style={css(`display:flex;align-items:flex-start;gap:14px;flex-wrap:wrap`)}>
                    <span style={css(`width:40px;height:40px;border-radius:12px;flex:none;display:grid;place-items:center;background:var(--accent-soft);color:var(--accent)`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:21px;line-height:1`)}>
                        {"dialpad"}
                      </span>
                    </span>
                    <div style={css(`flex:1;min-width:220px`)}>
                      <h2 style={css(`margin:0;font-family:'Instrument Serif',serif;font-weight:400;font-size:28px;line-height:1.1`)}>
                        {"Sur la caisse"}
                      </h2>
                      <div style={css(`font-size:13px;color:var(--ink-3);margin-top:5px;line-height:1.5`)}>
                        {"Connexion avec un code PIN à 4 chiffres, uniquement sur les caisses des établissements attribués."}
                      </div>
                    </div>
                  </div>
                  <div style={css(`display:grid;grid-template-columns:${vm.ui.rlCols};margin-top:22px;border-top:1px solid var(--line)`)}>
                    {vm.rl.pos.map((c, i7) => (
                      <Fragment key={i7}>
                        <div style={css(`padding:18px ${c.pr} 18px ${c.pl};border-left:${c.bl};border-top:${c.bt};min-width:0`)}>
                          <div style={css(`display:flex;align-items:baseline;justify-content:space-between;gap:10px`)}>
                            <span style={css(`font-size:15px;font-weight:600`)}>
                              {c.label}
                            </span>
                            <span style={css(`font-size:12px;color:var(--ink-3);white-space:nowrap`)}>
                              {c.n}
                            </span>
                          </div>
                          <div style={css(`font-size:12.5px;color:var(--ink-2);margin-top:6px;line-height:1.5;min-height:38px`)}>
                            {c.desc}
                          </div>
                          <div style={css(`display:flex;flex-direction:column;gap:7px;margin-top:12px`)}>
                            {c.keys.map((k, i8) => (
                              <Fragment key={i8}>
                                <span style={css(`display:flex;align-items:center;gap:8px;font-size:12.5px;color:${k.c}`)}>
                                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1`)}>
                                    {k.icon}
                                  </span>
                                  {k.label}
                                </span>
                              </Fragment>
                            ))}
                          </div>
                        </div>
                      </Fragment>
                    ))}
                  </div>
                  <div style={css(`border-top:1px solid var(--line);margin-top:2px`)}>
                    <button onClick={vm.rl.toggleAdv} style={css(`display:inline-flex;align-items:center;gap:4px;margin-top:16px;font-size:12.5px;font-weight:500;color:var(--accent);white-space:nowrap`)}>
                      {vm.rl.advLabel}
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1;transform:rotate(${vm.rl.advRot}deg);transition:transform .35s cubic-bezier(.3,1.4,.5,1)`)}>
                        {"expand_more"}
                      </span>
                    </button>
                  </div>
                  {vm.rl.adv && (
                    <>
                      <div style={css(`margin-top:14px;animation:rise .4s cubic-bezier(.22,1,.36,1) both`)}>
                        {vm.rl.readOnly && (
                          <>
                            <div style={css(`display:flex;gap:10px;align-items:center;padding:11px 14px;border-radius:12px;background:var(--hover);font-size:12.5px;color:var(--ink-2);margin-bottom:10px`)}>
                              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1`)}>
                                {"lock"}
                              </span>
                              {"Seuls le propriétaire et les administrateurs peuvent modifier les autorisations."}
                            </div>
                          </>
                        )}
                        <div style={css(`display:grid;grid-template-columns:${vm.ui.pmCols};gap:10px;padding:10px 0;border-bottom:1px solid var(--line);font-size:11px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-3)`)}>
                          <span>
                            {"Autorisation"}
                          </span>
                          <span style={css(`text-align:center;letter-spacing:${vm.ui.pmLs};font-size:${vm.ui.pmFs}`)}>
                            {"Caissier"}
                          </span>
                          <span style={css(`text-align:center;letter-spacing:${vm.ui.pmLs};font-size:${vm.ui.pmFs}`)}>
                            {"Serveur"}
                          </span>
                          <span style={css(`text-align:center;letter-spacing:${vm.ui.pmLs};font-size:${vm.ui.pmFs}`)}>
                            {"Manager"}
                          </span>
                        </div>
                        {vm.rl.matrix.map((m, i9) => (
                          <Fragment key={i9}>
                            <div style={css(`display:grid;grid-template-columns:${vm.ui.pmCols};gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line)`)}>
                              <span style={css(`min-width:0;font-size:13.5px;display:flex;align-items:center;gap:8px;flex-wrap:wrap`)}>
                                {m.label}
                                {m.sens && (
                                  <>
                                    <span style={css(`font-size:11px;font-weight:600;color:var(--warn);background:var(--warn-soft);padding:2px 7px;border-radius:6px`)}>
                                      {"Sensible"}
                                    </span>
                                  </>
                                )}
                              </span>
                              {m.cells.map((x, i10) => (
                                <Fragment key={i10}>
                                  <span style={css(`display:flex;justify-content:center`)}>
                                    <button onClick={x.toggle} aria-label={x.aria} style={css(`display:flex;align-items:center;justify-content:center;height:32px;width:44px;cursor:${x.cur};opacity:${x.op}`)}>
                                      {x.lock && (
                                        <>
                                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--pos)`)}>
                                            {"check_circle"}
                                          </span>
                                        </>
                                      )}
                                      {x.sw && (
                                        <>
                                          <span style={css(`position:relative;width:30px;height:18px;border-radius:9px;flex:none;background:${x.track};transition:background .25s`)}>
                                            <span style={css(`position:absolute;top:2px;left:${x.x}px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .35s cubic-bezier(.3,1.5,.5,1)`)} />
                                          </span>
                                        </>
                                      )}
                                    </button>
                                  </span>
                                </Fragment>
                              ))}
                            </div>
                          </Fragment>
                        ))}
                        <div style={css(`font-size:12px;color:var(--ink-3);margin-top:12px;line-height:1.5`)}>
                          {"Les changements sont envoyés à toutes les caisses de "}
                          {vm.biz.name}
                          {". Le Manager dispose toujours de toutes les autorisations."}
                        </div>
                      </div>
                    </>
                  )}
                </section>
                <section style={css(`background:var(--surface);border-radius:24px;padding:${vm.ui.tp};min-width:0;animation:rise .5s cubic-bezier(.22,1,.36,1) .05s both`)}>
                  <div style={css(`display:flex;align-items:flex-start;gap:14px;flex-wrap:wrap`)}>
                    <span style={css(`width:40px;height:40px;border-radius:12px;flex:none;display:grid;place-items:center;background:var(--hover);color:var(--ink-2)`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:21px;line-height:1`)}>
                        {"laptop_mac"}
                      </span>
                    </span>
                    <div style={css(`flex:1;min-width:220px`)}>
                      <h2 style={css(`margin:0;font-family:'Instrument Serif',serif;font-weight:400;font-size:28px;line-height:1.1`)}>
                        {"Sur le tableau de bord"}
                      </h2>
                      <div style={css(`font-size:13px;color:var(--ink-3);margin-top:5px;line-height:1.5`)}>
                        {"Compte personnel avec e-mail et mot de passe, depuis un ordinateur ou un téléphone. Sur invitation uniquement."}
                      </div>
                    </div>
                  </div>
                  <div style={css(`margin-top:18px;border-top:1px solid var(--line)`)}>
                    {vm.rl.web.map((w, i11) => (
                      <Fragment key={i11}>
                        <div style={css(`display:grid;grid-template-columns:${vm.ui.rwCols};gap:8px 18px;align-items:center;padding:16px 0;border-bottom:1px solid var(--line)`)}>
                          <span style={css(`min-width:0`)}>
                            <span style={css(`display:block;font-size:15px;font-weight:600`)}>
                              {w.label}
                            </span>
                            <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:3px`)}>
                              {w.n}
                            </span>
                          </span>
                          <span style={css(`font-size:13px;color:var(--ink-2);line-height:1.5`)}>
                            {w.desc}
                          </span>
                          <span style={css(`display:flex;align-items:center;gap:6px;font-size:12px;color:var(--ink-3);line-height:1.45`)}>
                            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1`)}>
                              {w.icon}
                            </span>
                            {w.who}
                          </span>
                        </div>
                      </Fragment>
                    ))}
                  </div>
                  <div style={css(`display:flex;gap:12px;align-items:flex-start;margin-top:18px;padding:14px 16px;border-radius:14px;background:var(--hover);font-size:12.5px;line-height:1.55;color:var(--ink-2)`)}>
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--accent)`)}>
                      {"verified_user"}
                    </span>
                    <span>
                      {"Personne ne peut attribuer un rôle supérieur au sien. L’organisation garde toujours au moins un propriétaire actif. Les changements de rôle et les désactivations demandent une confirmation."}
                    </span>
                  </div>
                </section>
              </>
            )}
          </>
        )}
        <div style={css(`display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:4px 2px 8px;font-size:12px;color:var(--ink-3)`)}>
          <span>
            {"Aucun compte n’est supprimé : un membre désactivé garde son historique de ventes et d’actions."}
          </span>
          <span>
            {vm.tm.foot}
          </span>
        </div>
      </div>
      <div onClick={vm.closeMember} style={css(`position:fixed;inset:0;z-index:83;background:rgba(20,16,12,.34);opacity:${vm.md.op};pointer-events:${vm.md.pe};transition:opacity .4s`)} />
      <aside data-testid="member-drawer" data-open={vm.md.op} style={css(`position:fixed;top:0;right:0;bottom:0;z-index:93;width:${vm.ui.edW};background:var(--surface-2);box-shadow:var(--shadow-pop);transform:${vm.md.tf};transition:transform .6s cubic-bezier(.22,1,.36,1);display:flex;flex-direction:column`)}>
        <div style={css(`display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px 14px 28px;border-bottom:1px solid var(--line)`)}>
          <span style={css(`font-size:12px;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
            {vm.md.kicker}
          </span>
          <button onClick={vm.closeMember} aria-label="Fermer" style={css(`width:36px;height:36px;border-radius:50%;display:grid;place-items:center`)} className="dte-h1">
            <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1`)}>
              {"close"}
            </span>
          </button>
        </div>
        <div style={css(`flex:1;overflow-y:auto`)}>
          {vm.md.has && (
            <>
              <div style={css(`padding:${vm.ui.odPad};display:flex;flex-direction:column;gap:24px`)}>
                <div style={css(`display:flex;gap:16px;align-items:center;animation:rise .5s cubic-bezier(.22,1,.36,1) .06s both`)}>
                  <span style={css(`width:56px;height:56px;border-radius:50%;flex:none;background:${vm.md.avBg};color:${vm.md.avC};display:grid;place-items:center;font-size:18px;font-weight:600`)}>
                    {vm.md.ini}
                  </span>
                  <div style={css(`min-width:0;flex:1`)}>
                    <h3 style={css(`margin:0;font-family:'Instrument Serif',serif;font-weight:400;font-size:34px;line-height:1.05;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`)}>
                      {vm.md.title}
                    </h3>
                    <div style={css(`display:flex;align-items:center;gap:8px;margin-top:6px;font-size:12.5px;color:${vm.md.stC}`)}>
                      <span style={css(`width:7px;height:7px;border-radius:50%;background:${vm.md.stC}`)} />
                      {vm.md.st}
                      <span style={css(`color:var(--ink-3)`)}>
                        {vm.md.since}
                      </span>
                    </div>
                  </div>
                </div>
                {vm.md.lockMsg.show && (
                  <>
                    <div style={css(`display:flex;gap:12px;align-items:flex-start;padding:13px 16px;border-radius:14px;background:var(--hover);font-size:12.5px;line-height:1.5;color:var(--ink-2);margin-top:-6px`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--ink-3)`)}>
                        {"lock"}
                      </span>
                      <span>
                        {vm.md.lockMsg.text}
                      </span>
                    </div>
                  </>
                )}
                <div style={css(`display:flex;flex-direction:column;gap:14px;animation:rise .5s cubic-bezier(.22,1,.36,1) .1s both`)}>
                  {vm.md.nameOn && (
                    <>
                      <div>
                        <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                          <span>
                            {"Nom et prénom"}
                          </span>
                        </div>
                        <input value={vm.md.d.name} onChange={vm.md.setName} disabled={vm.md.ro} placeholder="ex. Yassine Ben Ali" style={css(`width:100%;height:46px;border-radius:12px;background:var(--surface);padding:0 14px;font-size:14px;outline:0;transition:border-color .2s,box-shadow .2s`)} className="dte-f3" />
                        {vm.md.hasNameErr && (
                          <>
                            <div style={css(`display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--neg);margin-top:7px;animation:rise .3s ease both`)}>
                              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1`)}>
                                {"error"}
                              </span>
                              {vm.md.nameErr}
                            </div>
                          </>
                        )}
                      </div>
                    </>
                  )}
                  <div style={css(`display:grid;grid-template-columns:${vm.ui.edCols};gap:14px`)}>
                    {vm.md.emailOn && (
                      <>
                        <div>
                          <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                            <span>
                              {"E-mail"}
                            </span>
                            <span style={css(`font-weight:400;color:var(--ink-3);min-width:0;overflow:hidden;text-overflow:ellipsis`)}>
                              {vm.md.emailHint}
                            </span>
                          </div>
                          <input value={vm.md.d.email} onChange={vm.md.setEmail} disabled={vm.md.ro} inputMode="email" placeholder="prenom@exemple.tn" style={css(`width:100%;height:46px;border-radius:12px;background:var(--surface);padding:0 14px;font-size:14px;outline:0;transition:border-color .2s,box-shadow .2s`)} className="dte-f4" />
                          {vm.md.hasEmailErr && (
                            <>
                              <div style={css(`display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--neg);margin-top:7px;animation:rise .3s ease both`)}>
                                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1`)}>
                                  {"error"}
                                </span>
                                {vm.md.emailErr}
                              </div>
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
                <div style={css(`border:1px solid var(--line);border-radius:18px;animation:rise .5s cubic-bezier(.22,1,.36,1) .14s both`)}>
                  <button onClick={vm.md.togPos} style={css(`width:100%;display:flex;align-items:center;gap:12px;padding:16px;text-align:left;cursor:${vm.md.posCur}`)}>
                    <span style={css(`width:36px;height:36px;border-radius:11px;flex:none;display:grid;place-items:center;background:var(--accent-soft);color:var(--accent)`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1`)}>
                        {"dialpad"}
                      </span>
                    </span>
                    <span style={css(`flex:1;min-width:0`)}>
                      <span style={css(`display:block;font-size:14.5px;font-weight:600`)}>
                        {"Accès caisse"}
                      </span>
                      <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                        {vm.md.posSum}
                      </span>
                    </span>
                    <span style={css(`position:relative;width:30px;height:18px;border-radius:9px;flex:none;background:${vm.md.posTrack};transition:background .25s`)}>
                      <span style={css(`position:absolute;top:2px;left:${vm.md.posX}px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .35s cubic-bezier(.3,1.5,.5,1)`)} />
                    </span>
                  </button>
                  {vm.md.d.pos && (
                    <>
                      <div style={css(`padding:4px 16px 16px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:16px;animation:rise .35s cubic-bezier(.22,1,.36,1) both`)}>
                        <div style={css(`margin-top:12px`)}>
                          <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                            <span>
                              {"Rôle sur la caisse"}
                            </span>
                          </div>
                          <div style={css(`display:flex;padding:4px;border-radius:14px;background:var(--bg-2);border:1px solid var(--line);gap:2px`)}>
                            {vm.md.posRoles.map((m, i12) => (
                              <Fragment key={i12}>
                                <button onClick={m.pick} title={m.title} style={css(`flex:1;height:38px;border-radius:10px;font-size:13px;display:flex;align-items:center;justify-content:center;gap:6px;opacity:${m.op};background:${m.bg};color:${m.color};box-shadow:${m.shadow};font-weight:${m.fw};transition:background .25s,color .25s,box-shadow .25s`)}>
                                  {m.lock && (
                                    <>
                                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1`)}>
                                        {"lock"}
                                      </span>
                                    </>
                                  )}
                                  {m.label}
                                </button>
                              </Fragment>
                            ))}
                          </div>
                          <div style={css(`font-size:12px;color:var(--ink-3);margin-top:8px;line-height:1.5`)}>
                            {vm.md.posDesc}
                          </div>
                        </div>
                        {vm.md.isEdit && (
                          <>
                            <div style={css(`display:flex;align-items:center;gap:12px;flex-wrap:wrap`)}>
                              <span style={css(`flex:1;min-width:180px`)}>
                                <span style={css(`display:block;font-size:13.5px;font-weight:500`)}>
                                  {"Code PIN"}
                                </span>
                                <span style={css(`display:block;font-size:12px;color:${vm.md.pinC};margin-top:2px`)}>
                                  {vm.md.pinTxt}
                                </span>
                              </span>
                              <button onClick={vm.md.resetPin} style={css(`height:36px;padding:0 14px;border-radius:12px;border:1px solid var(--line-2);font-size:12.5px;font-weight:500;display:flex;align-items:center;gap:6px;white-space:nowrap;opacity:${vm.md.pinOp}`)} className="dte-h1">
                                <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1`)}>
                                  {"lock_reset"}
                                </span>
                                {"Réinitialiser"}
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
                <div style={css(`border:1px solid var(--line);border-radius:18px;animation:rise .5s cubic-bezier(.22,1,.36,1) .18s both`)}>
                  <button onClick={vm.md.togWeb} style={css(`width:100%;display:flex;align-items:center;gap:12px;padding:16px;text-align:left;cursor:${vm.md.webCur}`)}>
                    <span style={css(`width:36px;height:36px;border-radius:11px;flex:none;display:grid;place-items:center;background:var(--hover);color:var(--ink-2)`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:19px;line-height:1`)}>
                        {"laptop_mac"}
                      </span>
                    </span>
                    <span style={css(`flex:1;min-width:0`)}>
                      <span style={css(`display:block;font-size:14.5px;font-weight:600`)}>
                        {"Accès au tableau de bord"}
                      </span>
                      <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                        {vm.md.webSum}
                      </span>
                    </span>
                    {vm.md.webLocked && (
                      <>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--ink-3)`)}>
                          {"lock"}
                        </span>
                      </>
                    )}
                    {vm.md.webSwitch && (
                      <>
                        <span style={css(`position:relative;width:30px;height:18px;border-radius:9px;flex:none;background:${vm.md.webTrack};transition:background .25s`)}>
                          <span style={css(`position:absolute;top:2px;left:${vm.md.webX}px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .35s cubic-bezier(.3,1.5,.5,1)`)} />
                        </span>
                      </>
                    )}
                  </button>
                  {vm.md.d.web && (
                    <>
                      <div style={css(`padding:4px 16px 16px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:14px;animation:rise .35s cubic-bezier(.22,1,.36,1) both`)}>
                        <div style={css(`display:flex;flex-direction:column;gap:6px;margin-top:12px`)}>
                          {vm.md.webRoles.map((w, i13) => (
                            <Fragment key={i13}>
                              <button onClick={w.pick} style={css(`display:flex;align-items:center;gap:12px;padding:11px 14px;border-radius:14px;border:1px solid ${w.bd};background:${w.bg};text-align:left;opacity:${w.op};cursor:${w.cur};transition:border-color .2s,background .2s`)}>
                                <span style={css(`width:16px;height:16px;border-radius:50%;flex:none;border:1.5px solid ${w.rb};display:grid;place-items:center`)}>
                                  <span style={css(`width:8px;height:8px;border-radius:50%;background:var(--accent);transform:scale(${w.dot});transition:transform .3s cubic-bezier(.3,1.5,.5,1)`)} />
                                </span>
                                <span style={css(`flex:1;min-width:0`)}>
                                  <span style={css(`display:block;font-size:13.5px;font-weight:600`)}>
                                    {w.label}
                                  </span>
                                  <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px;line-height:1.4`)}>
                                    {w.desc}
                                  </span>
                                </span>
                                {w.lock && (
                                  <>
                                    <span title={w.why} style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1;color:var(--ink-3)`)}>
                                      {"lock"}
                                    </span>
                                  </>
                                )}
                              </button>
                            </Fragment>
                          ))}
                        </div>
                        {vm.md.inv.show && (
                          <>
                            <div style={css(`display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:12px 14px;border-radius:14px;background:${vm.md.inv.bg}`)}>
                              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:${vm.md.inv.c}`)}>
                                {vm.md.inv.icon}
                              </span>
                              <span style={css(`flex:1;min-width:160px;font-size:12.5px;line-height:1.45;color:var(--ink)`)}>
                                {vm.md.inv.text}
                              </span>
                              <button onClick={vm.md.inv.resend} style={css(`height:32px;padding:0 12px;border-radius:999px;background:var(--solid);color:var(--solid-ink);font-size:12px;font-weight:600;white-space:nowrap`)}>
                                {"Renvoyer"}
                              </button>
                              <button onClick={vm.md.inv.cancel} style={css(`height:32px;padding:0 12px;border-radius:999px;border:1px solid var(--line-2);font-size:12px;font-weight:500;white-space:nowrap`)} className="dte-h1">
                                {"Annuler"}
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
                <div style={css(`animation:rise .5s cubic-bezier(.22,1,.36,1) .22s both`)}>
                  <div style={css(`display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:12.5px;font-weight:500;color:var(--ink-2);margin-bottom:8px;white-space:nowrap`)}>
                    <span>
                      {"Établissements"}
                    </span>
                    <span style={css(`font-weight:400;color:var(--ink-3);min-width:0;overflow:hidden;text-overflow:ellipsis`)}>
                      {vm.md.brHint}
                    </span>
                  </div>
                  {vm.md.brAll && (
                    <>
                      <div style={css(`padding:13px 16px;border-radius:14px;background:var(--hover);font-size:13px;color:var(--ink-2)`)}>
                        {"Accès à tous les établissements de l’organisation."}
                      </div>
                    </>
                  )}
                  {vm.md.brList && (
                    <>
                      <div style={css(`border-top:1px solid var(--line)`)}>
                        {vm.md.brs.map((b, i14) => (
                          <Fragment key={i14}>
                            <button onClick={b.toggle} style={css(`width:100%;display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid var(--line);text-align:left;opacity:${vm.md.roOp}`)}>
                              <span style={css(`flex:1;min-width:0`)}>
                                <span style={css(`display:block;font-size:14px;font-weight:500`)}>
                                  {b.name}
                                </span>
                                <span style={css(`display:block;font-size:12px;color:${b.subC};margin-top:2px`)}>
                                  {b.sub}
                                </span>
                              </span>
                              <span style={css(`position:relative;width:30px;height:18px;border-radius:9px;flex:none;background:${b.track};transition:background .25s`)}>
                                <span style={css(`position:absolute;top:2px;left:${b.x}px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .35s cubic-bezier(.3,1.5,.5,1)`)} />
                              </span>
                            </button>
                          </Fragment>
                        ))}
                      </div>
                    </>
                  )}
                  {vm.md.hasBrErr && (
                    <>
                      <div style={css(`display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--neg);margin-top:7px;animation:rise .3s ease both`)}>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:15px;line-height:1`)}>
                          {"error"}
                        </span>
                        {vm.md.brErr}
                      </div>
                    </>
                  )}
                </div>
                {vm.md.isEdit && (
                  <>
                    <div style={css(`border:1px solid var(--line);border-radius:16px`)}>
                      <button onClick={vm.md.toggleAdv} style={css(`width:100%;display:flex;align-items:center;gap:12px;padding:14px 16px;text-align:left`)}>
                        <span style={css(`width:34px;height:34px;border-radius:10px;flex:none;display:grid;place-items:center;background:var(--hover);color:var(--ink-2)`)}>
                          <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                            {"tune"}
                          </span>
                        </span>
                        <span style={css(`flex:1;min-width:0`)}>
                          <span style={css(`display:block;font-size:14px;font-weight:600`)}>
                            {"Ce que "}
                            {vm.md.first}
                            {" peut faire"}
                          </span>
                          <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                            {"Selon son rôle · "}
                            {vm.md.advSum}
                          </span>
                        </span>
                        <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:20px;line-height:1;color:var(--ink-3);transform:rotate(${vm.md.advRot}deg);transition:transform .35s cubic-bezier(.3,1.4,.5,1)`)}>
                          {"expand_more"}
                        </span>
                      </button>
                      {vm.md.adv && (
                        <>
                          <div style={css(`padding:6px 16px 14px;border-top:1px solid var(--line);animation:rise .35s cubic-bezier(.22,1,.36,1) both`)}>
                            {vm.md.perms.map((k, i15) => (
                              <Fragment key={i15}>
                                <div style={css(`display:flex;align-items:center;gap:10px;padding:8px 0;font-size:13px;color:${k.c}`)}>
                                  <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:17px;line-height:1`)}>
                                    {k.icon}
                                  </span>
                                  <span style={css(`flex:1`)}>
                                    {k.label}
                                  </span>
                                </div>
                              </Fragment>
                            ))}
                            <button onClick={vm.md.toRoles} style={css(`margin-top:6px;font-size:12.5px;font-weight:500;color:var(--accent);display:flex;align-items:center;gap:2px`)}>
                              {"Modifier les autorisations des rôles"}
                              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1`)}>
                                {"arrow_forward"}
                              </span>
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                    <div style={css(`display:flex;gap:12px;align-items:flex-start;padding:14px 16px;border-radius:14px;background:var(--hover);font-size:12.5px;line-height:1.5;color:var(--ink-2)`)}>
                      <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;color:var(--ink-3)`)}>
                        {"history"}
                      </span>
                      <span style={css(`flex:1`)}>
                        {vm.md.activity}
                        {vm.md.canSales && (
                          <>
                            <button onClick={vm.md.toSales} style={css(`display:flex;align-items:center;gap:2px;margin-top:6px;font-size:12.5px;font-weight:500;color:var(--accent)`)}>
                              {"Voir ses ventes"}
                              <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:16px;line-height:1`)}>
                                {"arrow_forward"}
                              </span>
                            </button>
                          </>
                        )}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
        {vm.md.confirm && (
          <>
            <div style={css(`padding:16px 28px 20px;border-top:1px solid var(--line);display:flex;gap:10px;align-items:center;flex-wrap:wrap;animation:rise .3s ease both`)}>
              <span style={css(`flex:1 1 180px;font-size:13.5px`)}>
                <span style={css(`display:block;font-weight:600`)}>
                  {"Modifications non enregistrées"}
                </span>
                <span style={css(`display:block;font-size:12px;color:var(--ink-3);margin-top:2px`)}>
                  {"Elles seront perdues si vous fermez."}
                </span>
              </span>
              <button onClick={vm.md.keep} style={css(`height:46px;padding:0 18px;border-radius:14px;border:1px solid var(--line-2);font-size:13.5px;font-weight:600`)}>
                {"Continuer"}
              </button>
              <button onClick={vm.md.discard} style={css(`height:46px;padding:0 18px;border-radius:14px;background:var(--neg);color:#fff;font-size:13.5px;font-weight:600`)}>
                {"Abandonner"}
              </button>
            </div>
          </>
        )}
        {vm.md.noConfirm && (
          <>
            <div style={css(`padding:16px 28px 20px;border-top:1px solid var(--line);display:flex;gap:10px;align-items:center`)}>
              {vm.md.canToggleActive && (
                <>
                  <button onClick={vm.md.toggleActive} style={css(`height:46px;padding:0 14px;border-radius:14px;border:1px solid var(--line-2);font-size:13px;font-weight:600;display:flex;align-items:center;gap:6px;white-space:nowrap;color:${vm.md.actC}`)} className="dte-h5">
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1`)}>
                      {vm.md.actIcon}
                    </span>
                    {vm.md.actLabel}
                  </button>
                </>
              )}
              <div style={css(`flex:1`)} />
              <button onClick={vm.closeMember} style={css(`height:46px;padding:0 18px;border-radius:14px;border:1px solid var(--line-2);font-size:13.5px;font-weight:600`)}>
                {vm.md.cancelLbl}
              </button>
              {vm.md.canSave && (
                <>
                  <button data-testid="member-save" onClick={vm.md.save} style={css(`height:46px;padding:0 20px;border-radius:14px;background:var(--solid);color:var(--solid-ink);font-size:13.5px;font-weight:600;display:flex;align-items:center;gap:8px;white-space:nowrap`)}>
                    <span style={css(`font-family:'Material Symbols Rounded';font-weight:300;font-size:18px;line-height:1;animation:${vm.md.saveSpin}`)}>
                      {vm.md.saveIcon}
                    </span>
                    {vm.md.saveLabel}
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </aside>
    </div>
  );
}
