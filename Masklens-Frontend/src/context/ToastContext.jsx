import React, { createContext, useCallback, useContext, useState } from 'react';
import { CheckIcon, CloseIcon, AlertTriangleIcon } from '../components/Icons';

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message, options = {}) => {
      const rand = new Uint32Array(1);
      window.crypto.getRandomValues(rand);
      const id = `toast-${Date.now()}-${rand[0].toString(36).slice(0, 6)}`;
      const { type = 'success', actionLabel, onAction, duration = 4200 } = options;
      setToasts((prev) => [...prev, { id, message, type, actionLabel, onAction }]);
      if (duration > 0) {
        setTimeout(() => removeToast(id), duration);
      }
      return id;
    },
    [removeToast]
  );

  return (
    <ToastContext.Provider value={{ showToast, removeToast }}>
      {children}
      <div className="ml-toast-container" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`ml-toast ${t.type}`}>
            {t.type === 'success' && <CheckIcon size={16} />}
            {t.type === 'error' || t.type === 'warning' ? <AlertTriangleIcon size={16} /> : null}
            <span style={{ flex: 1 }}>{t.message}</span>
            {t.actionLabel && t.onAction && (
              <button
                type="button"
                onClick={() => {
                  t.onAction();
                  removeToast(t.id);
                }}
                style={{
                  background: 'rgba(255,255,255,0.16)',
                  color: '#fff',
                  border: '1px solid rgba(255,255,255,0.28)',
                  borderRadius: 6,
                  padding: '3px 9px',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                {t.actionLabel}
              </button>
            )}
            <button
              type="button"
              onClick={() => removeToast(t.id)}
              aria-label="Dismiss notification"
              style={{
                background: 'transparent',
                border: 0,
                color: 'rgba(255,255,255,0.8)',
                cursor: 'pointer',
                padding: 2,
                display: 'inline-flex',
              }}
            >
              <CloseIcon size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
