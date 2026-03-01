import {
  LayoutDashboard,
  Upload,
  Settings,
  History,
  BookOpen,
} from 'lucide-react';

interface SidebarProps {
  activeView: string;
  onViewChange: (view: string) => void;
  open: boolean;
}

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'upload', label: 'Upload Contract', icon: Upload },
  { id: 'reports', label: 'Past Reports', icon: History },
  { id: 'library', label: 'Golden Clauses', icon: BookOpen },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar({ activeView, onViewChange, open }: SidebarProps) {
  return (
    <div
      className="h-full shrink-0 bg-white border-r border-gray-200 flex flex-col transition-all duration-300 ease-in-out overflow-hidden"
      style={{ width: open ? '240px' : '64px' }}
    >
      {/* ── Nav items ───────────────────────────────────────────── */}
      <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-0.5">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const isActive = activeView === id;
          return (
            <button
              key={id}
              onClick={() => onViewChange(id)}
              title={!open ? label : undefined}
              className={`w-full flex items-center gap-4 px-3 py-3 rounded-xl transition-all duration-150 cursor-pointer group
                ${isActive
                  ? 'bg-blue-50 text-blue-600'
                  : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900'
                }`}
            >
              {/* Icon always centred when collapsed — fixed size so it never compresses */}
              <Icon className="w-6 h-6 shrink-0 transition-transform group-hover:scale-110" />

              {/* Label fades + collapses via CSS so the icon stays stable during animation */}
              <span
                className="text-[15px] font-semibold whitespace-nowrap overflow-hidden transition-all duration-300 ease-in-out"
                style={{
                  maxWidth: open ? '180px' : '0px',
                  opacity: open ? 1 : 0,
                }}
              >
                {label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* ── Footer ──────────────────────────────────────────────── */}
      <div className="px-3 py-4 border-t border-gray-100 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-blue-100 rounded-full flex items-center justify-center shrink-0">
            <span className="text-xs font-bold text-blue-700">JD</span>
          </div>
          <span
            className="text-sm font-semibold whitespace-nowrap overflow-hidden transition-all duration-300 ease-in-out text-gray-900"
            style={{
              maxWidth: open ? '160px' : '0px',
              opacity: open ? 1 : 0,
            }}
          >
            John Doe
          </span>
        </div>
      </div>
    </div>
  );
}
