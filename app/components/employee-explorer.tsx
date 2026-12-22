"use client";

import { useState, useCallback } from "react";
import { fetchCompanyEmployees, type EmployeeRecord } from "../utils/employees";

export function EmployeeExplorer() {
  const [companyName, setCompanyName] = useState("");
  const [employees, setEmployees] = useState<EmployeeRecord[]>([]);
  const [loadedAt, setLoadedAt] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchEmployees = useCallback(async () => {
    const trimmed = companyName.trim();
    if (!trimmed) return;

    setIsLoading(true);
    setError(null);
    try {
      const decoded = await fetchCompanyEmployees(trimmed);
      setEmployees(decoded);
      setLoadedAt(Date.now());
      if (decoded.length === 0) setError("No employees found (or all existing accounts are from an older version). Please create a new company/employee.");
    } catch (err) {
      console.error("Fetch failed:", err);
      setError("Could not load employee list. Check the company name.");
    } finally {
      setIsLoading(false);
    }
  }, [companyName]);

  return (
    <div className="space-y-4 rounded-2xl border border-border-low bg-card p-6 shadow-sm">
      <div className="space-y-1">
        <h3 className="text-lg font-semibold">Employee Registry</h3>
        <p className="text-sm text-muted">View all beneficiaries and their claiming status.</p>
      </div>

      <div className="flex gap-2">
        <input
          type="text"
          placeholder="Enter Company Name"
          value={companyName}
          onChange={(e) => setCompanyName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && fetchEmployees()}
          className="flex-1 rounded-lg border border-border-low bg-card px-4 py-2 text-sm outline-none transition focus:border-foreground/30"
        />
        <button
          onClick={fetchEmployees}
          disabled={isLoading || !companyName.trim()}
          className="rounded-lg bg-foreground px-4 py-2 text-sm font-bold text-background transition hover:opacity-90 disabled:opacity-40"
        >
          {isLoading ? "Loading..." : "Refresh List"}
        </button>
      </div>

      {error && <p className="text-xs text-amber-600 font-medium">{error}</p>}

      <div className="overflow-x-auto min-h-[100px]">
        {employees.length > 0 ? (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border-low">
                <th className="pb-2 font-bold uppercase tracking-wider text-muted">Name</th>
                <th className="pb-2 font-bold uppercase tracking-wider text-muted">Address</th>
                <th className="pb-2 font-bold uppercase tracking-wider text-muted text-right">Total</th>
                <th className="pb-2 font-bold uppercase tracking-wider text-muted text-right">Claimed</th>
                <th className="pb-2 font-bold uppercase tracking-wider text-muted text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-low">
              {employees.map((emp) => {
                const isFullyClaimed = emp.data.totalWithdrawn >= emp.data.totalAmount;
                const hasReachedCliff = Number(emp.data.cliffTime) * 1000 < loadedAt;
                
                return (
                  <tr key={emp.address} className="group hover:bg-foreground/[0.01]">
                    <td className="py-3 font-medium text-foreground">{emp.data.name}</td>
                    <td className="py-3 font-mono text-muted">{emp.data.beneficiary.slice(0, 4)}...{emp.data.beneficiary.slice(-4)}</td>
                    <td className="py-3 font-medium text-right">{emp.data.totalAmount.toString()}</td>
                    <td className="py-3 text-green-600 font-medium text-right">{emp.data.totalWithdrawn.toString()}</td>
                    <td className="py-3 text-center">
                      <span className={`inline-block rounded-full px-2 py-0.5 text-[9px] font-bold uppercase ${
                        isFullyClaimed ? "bg-green-100 text-green-700" : 
                        !hasReachedCliff ? "bg-amber-100 text-amber-700" :
                        "bg-blue-100 text-blue-700"
                      }`}>
                        {isFullyClaimed ? "Complete" : !hasReachedCliff ? "Locked (Cliff)" : "Vesting"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : !isLoading && !error && (
          <div className="py-10 text-center text-muted italic">Enter a company name and click Refresh to see employees.</div>
        )}
      </div>
    </div>
  );
}
