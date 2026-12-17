import React, { useEffect, useState } from 'react';
import { useAppState } from '../context/AppStateContext';
import { useToast } from '../context/ToastContext';
import { extractApiError, queryApi } from '../services/api';
import { MaskBadge, Modal } from '../components/ui/SharedUI';
import { SearchIcon } from '../components/Icons';

const CSO_PROFILE_SQL = 'SELECT cust_nm, dob_dt, mob_no, emailid FROM customers LIMIT 20';

export function CustomerProfilesPage() {
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState([]);
  const [explainList, setExplainList] = useState([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    let cancelled = false;
    queryApi
      .execute({ connectionId: 'saffron_bank', sql: CSO_PROFILE_SQL, parameters: [] })
      .then((res) => {
        if (!cancelled) {
          setRows(res?.rows || []);
          setExplainList(res?.explainMyMask || []);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const parsed = extractApiError(err, 'Customer profile lookup restricted by active policy.');
          setErrorMsg(`${parsed.code}: ${parsed.message}`);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const list = rows.filter(
    (c) => !search.trim() || Object.values(c).some((v) => String(v ?? '').toLowerCase().includes(search.toLowerCase()))
  );
  const cust = list[selectedIdx] || list[0] || null;

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Customer Profiles</h1>
          <div className="ml-page-sub">
            Customer service desk profiles served through backend-masked queries (no SQL editor access).
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="ml-banner-amber">
          <span>{errorMsg}</span>
        </div>
      )}

      <div style={{ position: 'relative', maxWidth: 360 }}>
        <SearchIcon size={17} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#5F6B7E' }} />
        <input
          className="in"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setSelectedIdx(0);
          }}
          placeholder="Search masked customer profile..."
          style={{ paddingLeft: 38 }}
        />
      </div>

      <div className="ml-split-tree" style={{ gridTemplateColumns: '290px 1fr' }}>
        <div className="bx" style={{ padding: 14 }}>
          {loading ? (
            <div style={{ padding: 12, color: '#5F6B7E', fontSize: 13 }}>Loading customer profiles...</div>
          ) : list.length === 0 ? (
            <div style={{ padding: 12, color: '#5F6B7E', fontSize: 13 }}>No authorized masked records returned.</div>
          ) : (
            list.map((c, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setSelectedIdx(idx)}
                className={`nv ${idx === selectedIdx ? 'on' : ''}`}
                style={{ height: 'auto', padding: '10px 12px', flexDirection: 'column', alignItems: 'flex-start', marginBottom: 4 }}
              >
                <span style={{ fontWeight: 600 }}>{c.cust_nm || `Customer #${idx + 1}`}</span>
                <span className="m" style={{ fontSize: 12, color: '#5F6B7E' }}>{c.emailid || c.mob_no || 'Masked'}</span>
              </button>
            ))
          )}
        </div>

        <div className="bx" style={{ padding: '22px 26px' }}>
          {!cust ? (
            <div style={{ color: '#5F6B7E' }}>Select a customer profile to view authorized masked fields.</div>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
                <div>
                  <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>{cust.cust_nm || 'Protected Profile'}</h2>
                  <div style={{ fontSize: 13, color: '#5F6B7E', marginTop: 3 }}>Backend dynamic masking enforced</div>
                </div>
                <MaskBadge mode="MASK" />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
                {Object.entries(cust).map(([colName, val]) => {
                  const exp = explainList.find((e) => (e.fieldName || e.columnName) === colName);
                  return (
                    <div key={colName} style={{ padding: 14, borderRadius: 10, border: '1px solid #E3E8EF' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                        <span className="lb m">{colName}</span>
                        <MaskBadge mode={exp?.decision || 'MASK'} />
                      </div>
                      <div className="m" style={{ fontWeight: 600 }}>{String(val ?? 'Redacted')}</div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

export function ComplaintsPage() {
  const { complaints, setComplaints } = useAppState();
  const { showToast } = useToast();
  const [selectedId, setSelectedId] = useState(complaints[0]?.id || 'CMP-4821');
  const [noteInput, setNoteInput] = useState('');
  const [newModal, setNewModal] = useState(false);
  const [newCust, setNewCust] = useState('Raj Kumar');
  const [newSubj, setNewSubj] = useState('');

  const active = complaints.find((c) => c.id === selectedId) || complaints[0];

  const handleAddNote = (e) => {
    e.preventDefault();
    if (!noteInput.trim() || !active) return;
    setComplaints((prev) =>
      prev.map((c) =>
        c.id === active.id
          ? { ...c, notes: [...c.notes, { who: 'Support Operator', time: 'Just now', text: noteInput.trim() }] }
          : c
      )
    );
    setNoteInput('');
    showToast(`Added service note to ${active.id}`);
  };

  return (
    <>
      <div className="ml-page-head">
        <div>
          <h1 className="ml-page-title">Customer Complaints (Local Support Queue)</h1>
          <div className="ml-page-sub">
            Customer service ticket workflow preserved in UI (no backend ticketing API in MaskLens PII gateway).
          </div>
        </div>
        <button type="button" className="btn pri" onClick={() => setNewModal(true)}>
          New complaint
        </button>
      </div>

      <div className="ml-split-tree" style={{ gridTemplateColumns: '320px 1fr' }}>
        <div className="bx" style={{ padding: 14 }}>
          {complaints.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedId(c.id)}
              className={`nv ${active?.id === c.id ? 'on' : ''}`}
              style={{ height: 'auto', padding: '10px 12px', flexDirection: 'column', alignItems: 'flex-start', marginBottom: 4 }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                <span className="m" style={{ fontWeight: 700 }}>{c.id}</span>
                <MaskBadge mode={c.status} />
              </div>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{c.subject}</span>
              <span style={{ fontSize: 12, color: '#5F6B7E' }}>{c.customer}</span>
            </button>
          ))}
        </div>

        {active && (
          <div className="bx" style={{ padding: '22px 26px', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 19, fontWeight: 700 }}>{active.subject}</h2>
                <div style={{ fontSize: 13, color: '#5F6B7E', marginTop: 4 }}>
                  {active.id} · {active.customer} ({active.customerId})
                </div>
              </div>
              <MaskBadge mode={active.status} />
            </div>

            <div style={{ borderTop: '1px solid #EEF1F6', paddingTop: 12 }}>
              {active.notes.map((n, i) => (
                <div key={i} style={{ padding: '10px 12px', background: '#F8FAFC', borderRadius: 8, marginBottom: 8 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#5F6B7E' }}>{n.who} · {n.time}</div>
                  <div style={{ fontSize: 13.5, marginTop: 4 }}>{n.text}</div>
                </div>
              ))}
            </div>

            <form onSubmit={handleAddNote} style={{ display: 'flex', gap: 10 }}>
              <input className="in" value={noteInput} onChange={(e) => setNoteInput(e.target.value)} placeholder="Add internal service note..." />
              <button type="submit" className="btn pri">Add note</button>
            </form>
          </div>
        )}
      </div>

      <Modal open={newModal} onClose={() => setNewModal(false)} title="Log service complaint">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label className="fl" htmlFor="cmp-cust">Customer</label>
            <input id="cmp-cust" className="in" value={newCust} onChange={(e) => setNewCust(e.target.value)} />
          </div>
          <div>
            <label className="fl" htmlFor="cmp-sub">Subject</label>
            <input id="cmp-sub" className="in" value={newSubj} onChange={(e) => setNewSubj(e.target.value)} placeholder="Issue summary" />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn sec" onClick={() => setNewModal(false)}>Cancel</button>
            <button
              type="button"
              className="btn pri"
              onClick={() => {
                if (!newSubj.trim()) return;
                const created = {
                  id: `CMP-${Math.floor(4900 + Math.random() * 99)}`,
                  customer: newCust.trim(),
                  customerId: 'CUS-LOCAL',
                  subject: newSubj.trim(),
                  status: 'Open',
                  created: 'Just now',
                  notes: [{ who: 'Support Operator', time: 'Just now', text: 'Ticket opened.' }],
                };
                setComplaints((prev) => [created, ...prev]);
                setSelectedId(created.id);
                setNewModal(false);
                setNewSubj('');
                showToast(`Created complaint ${created.id}`);
              }}
            >
              Create
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
