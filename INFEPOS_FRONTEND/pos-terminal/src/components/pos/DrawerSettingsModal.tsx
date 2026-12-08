import React, { useEffect, useState } from 'react';
import { X, Inbox, Printer, Usb, CheckCircle2, AlertCircle, Zap } from 'lucide-react';
import {
  type CashDrawerConfig,
  getCashDrawerConfig,
  saveCashDrawerConfig,
  openCashDrawer,
} from '../../services/cashDrawer';

interface DrawerSettingsModalProps {
  onClose: () => void;
}

const DrawerSettingsModal: React.FC<DrawerSettingsModalProps> = ({ onClose }) => {
  const [config, setConfig] = useState<CashDrawerConfig>(() => getCashDrawerConfig());
  const [printers, setPrinters] = useState<Array<{ name: string; isDefault?: boolean }>>([]);
  const [comPorts, setComPorts] = useState<string[]>([]);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [kicking, setKicking] = useState(false);

  useEffect(() => {
    const electron = (window as any)?.electron;
    if (electron?.printer?.getPrinters) {
      electron.printer
        .getPrinters()
        .then((list: any[]) => setPrinters(Array.isArray(list) ? list : []))
        .catch(() => {});
    }
    if (electron?.drawer?.listPorts) {
      electron.drawer
        .listPorts()
        .then((ports: string[]) => setComPorts(Array.isArray(ports) ? ports : []))
        .catch(() => {});
    }
  }, []);

  const updateConfig = (patch: Partial<CashDrawerConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    saveCashDrawerConfig(next);
  };

  const handleOpenDrawerNow = async () => {
    setKicking(true);
    setStatusMsg(null);
    const res = await openCashDrawer('TEST');
    setKicking(false);

    if (res.success) {
      setStatusMsg({
        type: 'success',
        text: `Cash drawer kick pulse sent to ${res.target || res.mode}. Push the drawer shut physically after counting.`,
      });
    } else {
      setStatusMsg({
        type: 'error',
        text: res.error || 'Could not trigger cash drawer. Check printer/COM port connection.',
      });
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.7)',
        backdropFilter: 'blur(4px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 9999,
        padding: '1rem',
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: '#ffffff',
          borderRadius: '20px',
          width: '100%',
          maxWidth: '500px',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            padding: '1.15rem 1.5rem',
            borderBottom: '1px solid #E2E8F0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: '#F8FAFC',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: '10px',
                background: '#EEF2FF',
                color: '#4F46E5',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Inbox size={20} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: '#0F172A' }}>
                Cash Drawer (Till) Control
              </h3>
              <p style={{ margin: 0, fontSize: '0.75rem', color: '#64748B' }}>
                ESC/POS hardware kick via Thermal Printer RJ11 or Serial COM
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            style={{
              background: 'none',
              border: 'none',
              color: '#64748B',
              cursor: 'pointer',
              padding: '4px',
            }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: '1.25rem 1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {statusMsg && (
            <div
              style={{
                padding: '0.7rem 0.9rem',
                borderRadius: '10px',
                fontSize: '0.8rem',
                display: 'flex',
                alignItems: 'center',
                gap: '0.5rem',
                background: statusMsg.type === 'success' ? '#F0FDF4' : '#FEF2F2',
                border: `1px solid ${statusMsg.type === 'success' ? '#86EFAC' : '#FCA5A5'}`,
                color: statusMsg.type === 'success' ? '#166534' : '#991B1B',
              }}
            >
              {statusMsg.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
              <span>{statusMsg.text}</span>
            </div>
          )}

          {/* Quick Open Button */}
          <button
            type="button"
            onClick={handleOpenDrawerNow}
            disabled={kicking}
            style={{
              width: '100%',
              padding: '0.85rem 1rem',
              borderRadius: '12px',
              border: 'none',
              background: 'linear-gradient(135deg, #4F46E5, #6366F1)',
              color: '#ffffff',
              fontWeight: 700,
              fontSize: '0.9rem',
              cursor: kicking ? 'wait' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              boxShadow: '0 4px 12px rgba(79, 70, 229, 0.25)',
            }}
          >
            <Zap size={17} />
            {kicking ? 'Sending Kick Pulse...' : 'Open Cash Drawer Now (No Sale)'}
          </button>

          {/* Connection Mode */}
          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#475569', marginBottom: '0.4rem', textTransform: 'uppercase' }}>
              Connection Type
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
              <button
                type="button"
                onClick={() => updateConfig({ mode: 'printer' })}
                style={{
                  padding: '0.6rem',
                  borderRadius: '10px',
                  border: `1.5px solid ${config.mode === 'printer' ? '#4F46E5' : '#CBD5E1'}`,
                  background: config.mode === 'printer' ? '#EEF2FF' : '#ffffff',
                  color: config.mode === 'printer' ? '#4338CA' : '#334155',
                  fontWeight: 600,
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.4rem',
                }}
              >
                <Printer size={15} /> Thermal Printer (RJ11)
              </button>
              <button
                type="button"
                onClick={() => updateConfig({ mode: 'serial' })}
                style={{
                  padding: '0.6rem',
                  borderRadius: '10px',
                  border: `1.5px solid ${config.mode === 'serial' ? '#4F46E5' : '#CBD5E1'}`,
                  background: config.mode === 'serial' ? '#EEF2FF' : '#ffffff',
                  color: config.mode === 'serial' ? '#4338CA' : '#334155',
                  fontWeight: 600,
                  fontSize: '0.8rem',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.4rem',
                }}
              >
                <Usb size={15} /> USB / Serial COM
              </button>
            </div>
          </div>

          {/* Printer or COM Port Picker */}
          {config.mode === 'printer' ? (
            <div>
              <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#475569', marginBottom: '0.35rem' }}>
                Receipt Printer
              </label>
              <select
                value={config.printerName}
                onChange={(e) => updateConfig({ printerName: e.target.value })}
                style={{
                  width: '100%',
                  padding: '0.55rem 0.75rem',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  fontSize: '0.85rem',
                  background: '#ffffff',
                }}
              >
                <option value="">System Default Printer</option>
                {printers.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name} {p.isDefault ? '(Default)' : ''}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#475569', marginBottom: '0.35rem' }}>
                Serial / COM Port {comPorts.length > 0 ? `(${comPorts.join(', ')} detected)` : '(No COM ports detected)'}
              </label>
              <input
                type="text"
                list="detected-com-ports"
                value={config.comPort}
                onChange={(e) => updateConfig({ comPort: e.target.value })}
                placeholder="e.g. COM3 or /dev/ttyUSB0"
                style={{
                  width: '100%',
                  padding: '0.55rem 0.75rem',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  fontSize: '0.85rem',
                  boxSizing: 'border-box',
                }}
              />
              <datalist id="detected-com-ports">
                {comPorts.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </div>
          )}

          {/* Auto-Open Triggers */}
          <div style={{ background: '#F8FAFC', padding: '0.85rem', borderRadius: '12px', border: '1px solid #E2E8F0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
              <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#334155', textTransform: 'uppercase' }}>
                Auto-Open Triggers
              </span>
              <select
                value={config.pin}
                onChange={(e) => updateConfig({ pin: Number(e.target.value) === 1 ? 1 : 0 })}
                style={{ fontSize: '0.75rem', padding: '2px 6px', borderRadius: '6px', border: '1px solid #CBD5E1' }}
              >
                <option value={0}>RJ11 Pin 2 (Standard)</option>
                <option value={1}>RJ11 Pin 5</option>
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.45rem', fontSize: '0.8rem', color: '#334155' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={config.openOnCashSale}
                  onChange={(e) => updateConfig({ openOnCashSale: e.target.checked })}
                />
                Cash Sale
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={config.openOnCashReturn}
                  onChange={(e) => updateConfig({ openOnCashReturn: e.target.checked })}
                />
                Cash Return
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={config.openOnShiftOpen}
                  onChange={(e) => updateConfig({ openOnShiftOpen: e.target.checked })}
                />
                Shift Open
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={config.openOnShiftClose}
                  onChange={(e) => updateConfig({ openOnShiftClose: e.target.checked })}
                />
                Shift Close (Cash Up)
              </label>
            </div>
          </div>

          <p style={{ margin: 0, fontSize: '0.72rem', color: '#64748B', textAlign: 'center' }}>
            Note: Retail cash drawers are spring-loaded and must be pushed shut physically after use.
          </p>
        </div>
      </div>
    </div>
  );
};

export default DrawerSettingsModal;

