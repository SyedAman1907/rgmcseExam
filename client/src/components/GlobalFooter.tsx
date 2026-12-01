import { Link } from 'react-router-dom';

export function GlobalFooter() {
  return (
    <footer className="w-full border-t border-[var(--border-color)] bg-[var(--bg-secondary)] py-5 px-4 sm:px-6 mt-auto">
      <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4 text-xs text-[var(--text-secondary)]">
        <div className="text-center md:text-left space-y-0.5">
          <div className="font-semibold text-[var(--text-primary)]">
            Rajeev Gandhi Memorial College of Engineering &amp; Technology (Autonomous)
          </div>
          <div>
            Department of Computer Science &amp; Engineering • ExamSeat AI • Academic Year 2026–2027
          </div>
          <div>© 2026 RGMCET – Department of CSE. All Rights Reserved.</div>
        </div>

        <nav className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 font-medium">
          <Link to="/login" className="hover:text-[var(--accent-primary)] transition">
            Home
          </Link>
          <Link to="/student" className="hover:text-[var(--accent-primary)] transition">
            Student Portal
          </Link>
          <Link to="/faculty" className="hover:text-[var(--accent-primary)] transition">
            Faculty Portal
          </Link>
          <Link to="/admin" className="hover:text-[var(--accent-primary)] transition">
            Administrator Portal
          </Link>
        </nav>
      </div>
    </footer>
  );
}
