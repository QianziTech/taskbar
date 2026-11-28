import { useState } from 'react';
import type { Call } from '../contracts.js';
import { Tasks } from './tasks/Tasks.js';
import { Workspaces } from './workspaces/Workspaces.js';
import styles from '../style.css';

export function Panel({ call }: { call: Call }) {
  const [tab, setTab] = useState('tasks');
  return (
    <section className="tb-panel">
      <style>{styles}</style>
      <header className="tb-header">
        <div>
          <h1>TaskBar</h1>
          <p>任务材料与 Hook 工作区</p>
        </div>
        <span className="tb-readonly">任务只读</span>
      </header>
      <nav className="tb-tabs" aria-label="TaskBar 页面">
        <button aria-pressed={tab === 'tasks'} onClick={() => setTab('tasks')}>
          任务看板
        </button>
        <button
          aria-pressed={tab === 'workspaces'}
          onClick={() => setTab('workspaces')}
        >
          Hook 工作区
        </button>
      </nav>
      {tab === 'tasks' ? <Tasks call={call} /> : <Workspaces call={call} />}
    </section>
  );
}
