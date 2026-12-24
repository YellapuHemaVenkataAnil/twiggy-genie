/** Shown once: the server keeps only a hash, so it cannot be looked up again. */
export function RecoveryCode({ code, onDone }: { code: string; onDone: () => void }) {
  return (
    <div className="card space-y-3">
      <h2 className="text-lg font-bold">Save your recovery code</h2>
      <p className="text-sm text-stone-600">
        It is the only way to reset a forgotten password, and it is shown just this once.
      </p>
      <p className="rounded-lg bg-stone-100 p-3 text-center font-mono text-lg select-all">{code}</p>
      <button type="button" className="btn w-full" onClick={onDone}>
        I have saved it
      </button>
    </div>
  );
}
