import json
from pathlib import Path
import subprocess
import sys

import pytest

from core import git_docs as gd
from core.paths import TaskError, resolve_docs_root, parse_task
from core.workspace import detect_workspace
from core.governance import write_binding_receipt
from hook_entry import handle_event, handle_workspace_event


def repo(path):
    path.mkdir()
    gd.git(path, 'init', '-b', 'master')
    gd.git(path, 'config', 'user.name', 'Docgov Test')
    gd.git(path, 'config', 'user.email', 'docgov@example.invalid')
    (path / '.gitignore').write_text('.governance/\n', encoding='utf-8')
    gd.git(path, 'add', '.gitignore')
    gd.git(path, 'commit', '-m', 'initial')
    return path


def task(root, name='task', task_id='T-1'):
    rel = f'm/active/{name}'
    directory = root / rel
    directory.mkdir(parents=True)
    (directory / 'README.md').write_text(f'---\ntask_id: {task_id}\nstate: active\n---\n# Task\n\n## 目标\n\nImplement task.\n', encoding='utf-8')
    return rel


def committed_task(root):
    rel = task(root)
    gd.closeout(root, rel, 'create', 'create task', [], True)
    return rel


def docgov(root, *args):
    script = Path(__file__).resolve().parents[1] / 'scripts/docgov.py'
    result = subprocess.run([sys.executable, '-X', 'utf8', str(script), '--docs-root', str(root), *args],
                            capture_output=True, encoding='utf-8', timeout=30)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def test_closeout_preserves_other_index_and_worktree_and_runs_native_hook(tmp_path):
    root = repo(tmp_path / 'docs')
    gd.configure(root, None, 'master', False, True)
    rel = task(root)
    (root / 'other.txt').write_text('staged', encoding='utf-8')
    gd.git(root, 'add', 'other.txt')
    (root / 'other.txt').write_text('unstaged', encoding='utf-8')
    preview = gd.closeout(root, rel, 'create', 'initial task', [], False)
    assert preview['files'] == [rel + '/README.md']
    result = gd.closeout(root, rel, 'create', 'initial task', [], True)
    assert result['status'] == 'committed'
    assert result['remaining'] == []
    assert gd.git(root, 'show', ':other.txt') == 'staged'
    assert (root / 'other.txt').read_text() == 'unstaged'
    assert 'other.txt' not in gd.git(root, 'show', '--format=', '--name-only', 'HEAD')
    assert gd.closeout(root, rel, 'handoff', 'repeat', [], True)['status'] == 'noop'


def test_partial_staging_is_not_overwritten(tmp_path):
    root = repo(tmp_path / 'docs')
    rel = committed_task(root)
    file = root / rel / 'README.md'
    file.write_text(file.read_text() + '\nstaged\n')
    gd.git(root, 'add', rel)
    saved = gd.git(root, 'show', f':{rel}/README.md')
    file.write_text(file.read_text() + '\nunstaged\n')
    with pytest.raises(TaskError, match='部分暂存'):
        gd.closeout(root, rel, 'handoff', 'changes', [], True)
    assert gd.git(root, 'show', f':{rel}/README.md') == saved
    assert 'unstaged' in file.read_text()


def test_hook_rejects_outside_scope_and_bad_message_without_losing_changes(tmp_path):
    root = repo(tmp_path / 'docs')
    rel = committed_task(root)
    gd.configure(root, None, 'master', None, True)
    (root / 'unrelated.md').write_text('keep')
    gd.git(root, 'add', 'unrelated.md')
    with pytest.raises(TaskError, match='范围外'):
        gd.git(root, 'commit', '-m', f'docs(T-1): handoff stage\n\nDocgov-Task: {rel}')
    with pytest.raises(TaskError, match='提交信息'):
        gd.git(root, 'commit', '-m', 'wrong')
    assert gd.git(root, 'show', ':unrelated.md') == 'keep'


def test_archive_and_index_update_are_one_commit(tmp_path):
    root = repo(tmp_path / 'docs')
    rel = committed_task(root)
    gd.configure(root, None, 'master', None, True)
    target = root / 'm/archive/task'
    target.parent.mkdir()
    (root / rel).rename(target)
    (root / 'm/README.md').write_text('[task](archive/task/README.md)\n')
    result = gd.closeout(root, rel, 'archive', 'archive accepted task', ['m/README.md'], True)
    assert result['remaining'] == []
    files = gd.git(root, 'show', '--format=', '--name-only', '--no-renames', 'HEAD')
    assert 'm/README.md' in files and 'm/active/task/README.md' in files and 'm/archive/task/README.md' in files
    assert 'docs(T-1): archive' in gd.git(root, 'log', '-1', '--format=%s')


def test_two_source_worktrees_resolve_one_formal_root_and_drafts_stay_separate(tmp_path):
    source = repo(tmp_path / 'source')
    second = tmp_path / 'source-two'
    gd.git(source, 'worktree', 'add', '-b', 'feature', str(second))
    docs = repo(tmp_path / 'documents')
    rel = committed_task(docs)
    gd.configure(docs, source, 'master', None)
    draft = tmp_path / 'draft'
    gd.start(docs, rel, draft)
    original = (docs / rel / 'README.md').read_text()
    (draft / rel / 'README.md').write_text(original + '\nNew phase.\n')
    for current in (source, second):
        assert resolve_docs_root(None, current) == docs
        assert detect_workspace(current)['docs_root'] == str(docs)
    assert (docs / rel / 'README.md').read_text() == original
    gd.closeout(draft, rel, 'handoff', 'phase one', [], True)
    assert gd.integrate(docs, rel, 'task/T-1', [])['status'] == 'integrated'
    assert 'New phase' in (resolve_docs_root(None, second) / rel / 'README.md').read_text()
    assert resolve_docs_root(str(draft), source) == draft


def test_sensitive_merge_requires_confirmation_and_divergence_retains_commits(tmp_path):
    docs = repo(tmp_path / 'docs')
    rel = committed_task(docs)
    gd.configure(docs, None, 'master', None)
    draft = tmp_path / 'draft'
    gd.start(docs, rel, draft)
    (draft / rel / 'verification.md').write_text('actual results\n')
    gd.closeout(draft, rel, 'review', 'record results', [], True)
    (docs / 'independent.txt').write_text('other task')
    gd.git(docs, 'add', 'independent.txt')
    gd.git(docs, 'commit', '-m', 'parallel task')
    assert gd.integrate(docs, rel, 'task/T-1', [])['status'] == 'confirmation_required'
    assert gd.integrate(docs, rel, 'task/T-1', [], True)['status'] == 'integrated'
    assert len(gd.git(docs, 'rev-list', '--parents', '-n', '1', 'HEAD').split()) == 3
    assert (docs / 'independent.txt').read_text() == 'other task'


def test_merge_conflict_keeps_both_sides_and_conflict_paths(tmp_path):
    docs = repo(tmp_path / 'docs')
    rel = committed_task(docs)
    gd.configure(docs, None, 'master', None)
    draft = tmp_path / 'draft'
    gd.start(docs, rel, draft)
    for checkout, value in ((docs, 'formal'), (draft, 'draft')):
        file = checkout / rel / 'README.md'
        file.write_text(file.read_text().replace('Implement task.', value))
        gd.closeout(checkout, rel, 'scope', value, [], True)
    with pytest.raises(TaskError, match='CONFLICT'):
        gd.integrate(docs, rel, 'task/T-1', [], True)
    assert rel + '/README.md' in gd.git(docs, 'diff', '--name-only', '--diff-filter=U')
    assert '<<<<<<<' in (docs / rel / 'README.md').read_text()


def test_publish_update_and_divergence_preserve_local_history(tmp_path):
    remote = tmp_path / 'remote.git'
    gd.git(tmp_path, 'init', '--bare', '-b', 'master', str(remote))
    first = repo(tmp_path / 'first')
    rel = committed_task(first)
    gd.configure(first, None, 'master', None)
    gd.git(first, 'remote', 'add', 'origin', str(remote))
    gd.transfer(first, 'origin', True)
    second = tmp_path / 'second'
    gd.git(tmp_path, 'clone', str(remote), str(second))
    gd.git(second, 'config', 'user.name', 'Test')
    gd.git(second, 'config', 'user.email', 'test@example.invalid')
    gd.configure(second, None, 'master', None)
    (first / rel / 'phase.md').write_text('phase one')
    gd.closeout(first, rel, 'handoff', 'phase', [], True)
    gd.transfer(first, 'origin', True)
    gd.transfer(second, 'origin', False)
    assert gd.git(first, 'rev-parse', 'HEAD') == gd.git(second, 'rev-parse', 'HEAD')
    for root in (first, second):
        (root / rel / 'phase.md').write_text(root.name)
        gd.closeout(root, rel, 'handoff', root.name, [], True)
    gd.transfer(first, 'origin', True)
    before = gd.git(second, 'rev-parse', 'HEAD')
    with pytest.raises(TaskError):
        gd.transfer(second, 'origin', False)
    assert gd.git(second, 'rev-parse', 'HEAD') == before
    assert (second / rel / 'phase.md').read_text() == 'second'


def test_bound_hook_is_opt_in_and_plain_stop_stays_quiet(tmp_path):
    docs = repo(tmp_path / 'docs')
    rel = committed_task(docs)
    write_binding_receipt(docs, 'session', rel, 'codex')
    (docs / rel / 'phase.md').write_text('stage')
    event = {'event': 'Stop', 'session_id': 'session', 'last_assistant_message': 'ordinary answer'}
    assert handle_event(event, docs, harness='codex')['reason'] == 'no_completion_signal'
    event['last_assistant_message'] = 'DOCGOV_GIT_CLOSEOUT ' + json.dumps({
        'action': 'handoff', 'summary': 'phase', 'paths': [rel + '/phase.md'],
    })
    result = handle_event(event, docs, harness='codex')
    assert result['git']['status'] == 'preview'
    gd.configure(docs, None, 'master', True)
    assert handle_event(dict(event, aborted=True), docs, harness='codex')['status'] == 'warning'
    assert not gd.git(docs, 'log', '--format=%s', '--grep=handoff')
    result = handle_event(event, docs, harness='codex')
    assert result['git']['status'] == 'committed'
    assert handle_event(event, docs, harness='codex')['git']['status'] == 'noop'
    assert 'state: active' in (docs / rel / 'README.md').read_text()


def test_automatic_cli_keeps_independent_tasks_shared_index_and_old_drafts_separate(tmp_path):
    docs = repo(tmp_path / 'docs')
    gd.configure(docs, None, 'master', True, True)
    first = task(docs)
    second = task(docs, 'second', 'T-2')
    for rel in (first, second):
        result = docgov(docs, 'git-closeout', '--automatic', '--task', rel, '--action', 'create',
                        '--summary', 'initial task', '--path', rel + '/README.md')
        assert result['status'] == 'committed'
    (docs / 'm/README.md').write_text('shared index for both tasks')
    gd.git(docs, 'add', 'm/README.md')
    (docs / first / 'draft.md').write_text('unrelated old draft')
    for rel in (first, second):
        (docs / rel / 'phase.md').write_text(rel)
    with pytest.raises(TaskError, match='draft.md'):
        gd.closeout(docs, first, 'scope', 'new scope', [], automatic=True, paths=[first + '/phase.md'])
    manual = gd.closeout(docs, first, 'scope', 'new scope', [], True, paths=[first + '/phase.md'])
    assert manual['status'] == 'committed'
    assert manual['files'] == [first + '/phase.md']
    assert gd.closeout(docs, second, 'handoff', 'second task phase', [], automatic=True,
                       paths=[second + '/phase.md'])['status'] == 'committed'
    assert docgov(docs, 'git-closeout', '--automatic', '--task', second, '--action', 'handoff',
                  '--summary', 'same node', '--path', second + '/phase.md')['status'] == 'noop'
    assert gd.git(docs, 'show', ':m/README.md') == 'shared index for both tasks'
    assert gd.git(docs, 'ls-files', '--others', '--exclude-standard').strip() == first + '/draft.md'
    assert gd.git(docs, 'log', '--format=%s', '--grep=docs(T-1):').splitlines() == [
        'docs(T-1): scope new scope', 'docs(T-1): create initial task',
    ]
    assert gd.git(docs, 'log', '--format=%s', '--grep=docs(T-2):').splitlines() == [
        'docs(T-2): handoff second task phase', 'docs(T-2): create initial task',
    ]
    assert gd.git(docs, 'branch', '--list').split() == ['*', 'master']


def test_combined_stop_archives_before_committing_and_tags_final_material(tmp_path, reviewer_stub):
    from conftest import VERIFICATION_OK, write_task
    from core.review import record_acceptance

    docs = repo(tmp_path / 'docs')
    directory = write_task(docs, 'm', 'task', frontmatter={'state': 'active', 'task_id': 'T-1'},
                           extra_files={'verification.md': VERIFICATION_OK})
    rel = directory.relative_to(docs).as_posix()
    archive = 'm/archive/task'
    gd.configure(docs, None, 'master', True, True)
    (docs / 'm/README.md').write_text('[Task](active/task/README.md)\n')
    gd.closeout(docs, rel, 'create', 'initial task and index', ['m/README.md'], True)
    record_acceptance(directory, 'active', user_confirmation='owner accepted results', evidence=['site evidence'])
    write_binding_receipt(docs, 'session', rel, 'codex')
    marker = {'action': 'accept', 'summary': 'accepted and archived', 'include': ['m/README.md'],
              'paths': [rel + '/README.md', rel + '/verification.md', archive + '/README.md',
                        archive + '/verification.md', archive + '/reviews/acceptance.json', archive + '/reviews/formal.json']}
    event = {'event': 'Stop', 'session_id': 'session', 'cwd': str(docs),
             'last_assistant_message': 'DOCGOV_COMPLETE\nDOCGOV_GIT_CLOSEOUT ' + json.dumps(marker)}
    result = handle_workspace_event(event, docs_root=str(docs), repo=str(docs), harness='codex')
    assert result['reason'] == 'archived', result
    assert result['git']['status'] == 'committed', result
    assert len(reviewer_stub) == 1
    commit = result['git']['commit']
    assert gd.git(docs, 'show', '-s', '--format=%s', commit).strip() == 'docs(T-1): archive accepted and archived'
    assert gd.git(docs, 'diff', '--cached', '--name-only') == ''
    assert 'archive/task/README.md' in gd.git(docs, 'show', f'{commit}:m/README.md')
    assert gd.git(docs, 'tag', '--list') == ''
    tag = docgov(docs, 'git-milestone', '--task', archive, '--commit', commit, '--name', 'site-acceptance',
                 '--summary', 'Site signed off')['tag']
    assert gd.git(docs, 'cat-file', '-t', tag).strip() == 'tag'
    assert 'state: archived' in gd.git(docs, 'show', f'{tag}:{archive}/README.md')
    assert 'site evidence' in gd.git(docs, 'show', f'{tag}:{archive}/reviews/acceptance.json')


def test_acceptance_tag_is_immutable_after_reopen_and_must_point_to_formal_task(tmp_path):
    from core.finalize import reopen
    from core.review import record_acceptance

    docs = repo(tmp_path / 'docs')
    rel = committed_task(docs)
    gd.configure(docs, None, 'master', True)
    other = task(docs, 'other', 'T-2')
    gd.closeout(docs, other, 'handoff', 'other delivery', [], True)
    with pytest.raises(TaskError, match='请选择 T-1'):
        gd.milestone(docs, rel, 'HEAD', 'site-acceptance', 'site signed off')
    record_acceptance(docs / rel, 'active', user_confirmation='owner accepted results', evidence=['original acceptance'])
    paths = [rel + '/README.md', rel + '/reviews/acceptance.json']
    accepted = gd.closeout(docs, rel, 'accept', 'site signed off', [], automatic=True, paths=paths)['commit']
    tag = gd.milestone(docs, rel, accepted, 'site-acceptance', 'site signed off')['tag']
    assert reopen(docs / rel, 'active', reason='follow-up correction')['status'] == 'reopened'
    gd.closeout(docs, rel, 'reopen', 'follow-up correction', [], automatic=True, paths=paths)
    with pytest.raises(TaskError, match='already exists'):
        gd.milestone(docs, rel, accepted, 'site-acceptance', 'replacement')
    assert gd.git(docs, 'rev-parse', tag + '^{commit}').strip() == accepted
    assert 'revoked_on' not in gd.git(docs, 'show', f'{tag}:{rel}/reviews/acceptance.json')
    assert 'revoked_on' in gd.git(docs, 'show', f'HEAD:{rel}/reviews/acceptance.json')

    draft = tmp_path / 'draft'
    gd.start(docs, rel, draft)
    (draft / rel / 'phase.md').write_text('unmerged delivery')
    with pytest.raises(TaskError, match='正式 checkout'):
        gd.closeout(draft, rel, 'handoff', 'draft work', [], automatic=True, paths=[rel + '/phase.md'])
    draft_commit = gd.closeout(draft, rel, 'handoff', 'draft work', [], True)['commit']
    with pytest.raises(TaskError, match='正式 docs 分支'):
        gd.milestone(docs, rel, draft_commit, 'draft-delivery', 'unmerged')


def test_new_task_branch_and_failure_leave_inputs_intact(tmp_path):
    docs = repo(tmp_path / 'docs')
    gd.configure(docs, None, 'master', None)
    draft = tmp_path / 'draft'
    gd.start(docs, 'm/active/new', draft, 'NEW-1')
    task(draft, 'new', 'NEW-1')
    gd.closeout(draft, 'm/active/new', 'create', 'new task', [], True)
    assert gd.integrate(docs, 'm/active/new', 'task/NEW-1', [])['status'] == 'confirmation_required'
    gd.integrate(docs, 'm/active/new', 'task/NEW-1', [], True)
    with pytest.raises(TaskError, match='非本任务'):
        gd.closeout(docs, 'm/active/new', 'handoff', 'bad', ['other/README.md'], True)
    hook = docs / '.git/hooks/commit-msg'
    hook.write_text('#!/bin/sh\nexit 1\n')
    hook.chmod(0o755)
    (docs / 'm/active/new/new.md').write_text('keep')
    before = gd.git(docs, 'rev-parse', 'HEAD')
    with pytest.raises(TaskError):
        gd.closeout(docs, 'm/active/new', 'handoff', 'rejected', [], True)
    assert gd.git(docs, 'rev-parse', 'HEAD') == before
    assert (docs / 'm/active/new/new.md').read_text() == 'keep'


def test_existing_lifecycle_acceptance_reopen_and_archive_use_scoped_history(tmp_path):
    from core.review import record_acceptance
    from core.finalize import reopen, finalize
    docs = repo(tmp_path / 'docs')
    rel = committed_task(docs)
    directory = docs / rel
    (docs / 'm/README.md').write_text('[Task](active/task/README.md)\n')
    gd.closeout(docs, rel, 'handoff', 'index', ['m/README.md'], True)
    record_acceptance(directory, 'active', user_confirmation='test owner accepted the actual sample', evidence=['fixture acceptance'])
    gd.closeout(docs, rel, 'accept', 'sample acceptance', [], True)
    assert reopen(directory, 'active', reason='test owner requests correction')['status'] == 'reopened'
    gd.closeout(docs, rel, 'reopen', 'correct sample', [], True)
    record_acceptance(directory, 'active', user_confirmation='test owner accepted corrected sample', evidence=['fixture correction'])
    assert finalize(directory, 'active', docs/'m', docs/'m/archive')['status'] == 'archived'
    result = gd.closeout(docs, rel, 'archive', 'archive sample and index', ['m/README.md'], True)
    assert result['remaining'] == []
    assert 'archive/task/README.md' in (docs/'m/README.md').read_text()
    history = gd.git(docs, 'log', '--format=%s', '--grep=T-1')
    for action in ('create', 'handoff', 'accept', 'reopen', 'archive'):
        assert f': {action}' in history


def test_custom_hook_path_is_honored_and_existing_hook_not_overwritten(tmp_path):
    docs = repo(tmp_path / 'docs')
    gd.git(docs, 'config', 'core.hooksPath', '.hooks')
    with pytest.raises(TaskError, match='相对 core.hooksPath'):
        gd.configure(docs, None, 'master', False, True)
    assert gd.option(docs, 'formalRoot') == ''
    hooks = tmp_path / 'shared-hooks'
    gd.git(docs, 'config', 'core.hooksPath', str(hooks))
    gd.configure(docs, None, 'master', False, True)
    hook = hooks/'commit-msg'
    content = hook.read_text()
    with pytest.raises(TaskError, match='已有 commit-msg'):
        gd.configure(docs, None, 'master', True, True)
    assert hook.read_text() == content
    assert gd.option(docs, 'autoCommit') == 'false'
    rel = task(docs)
    gd.closeout(docs, rel, 'create', 'task', [], True)
    draft = tmp_path/'draft'
    gd.start(docs, rel, draft)
    (draft/'outside.md').write_text('outside')
    gd.git(draft, 'add', '.')
    with pytest.raises(TaskError, match='提交信息'):
        gd.git(draft, 'commit', '-m', 'bad message')


def test_relative_source_doc_declaration_uses_registered_root_in_every_worktree(tmp_path):
    source = repo(tmp_path/'source')
    (source/'AGENTS.md').write_text('---\ndocgov:\n  docs_root: docs\n---\n# Project\n')
    gd.git(source, 'add', 'AGENTS.md')
    gd.git(source, 'commit', '-m', 'declare docs')
    second = tmp_path/'second'
    gd.git(source, 'worktree', 'add', '-b', 'other', str(second))
    docs = repo(tmp_path/'formal')
    committed_task(docs)
    gd.configure(docs, source, 'master', None)
    for cwd in (source, second):
        assert detect_workspace(cwd)['docs_root'] == str(docs)
        assert resolve_docs_root(None, cwd) == docs
        # An obsolete local copy must not steal a logical docs/ reference.
        old = cwd/'docs/m/active/task'
        old.mkdir(parents=True)
        (old/'README.md').write_text('obsolete')
        target = 'docs/m/active/task/README.md'
        assert detect_workspace(cwd, task=target)['task']['path'] == str(docs/'m/active/task')
        assert parse_task(docs, 'docs/m/active/task')['task_dir'] == docs/'m/active/task'
        result = handle_workspace_event({'event':'UserPromptSubmit','session_id':cwd.name,'cwd':str(cwd),'prompt':'执行 '+target}, repo=str(cwd), harness='codex')
        assert result['status'] == 'bound', result


def test_task_branch_cannot_hide_unrelated_changes_by_reverting_them(tmp_path):
    docs = repo(tmp_path / 'docs')
    rel = committed_task(docs)
    gd.configure(docs, None, 'master', None)
    draft = tmp_path/'draft'
    gd.start(docs, rel, draft)
    (draft/'unrelated.md').write_text('outside')
    gd.git(draft, 'add', '.')
    gd.git(draft, 'commit', '-m', 'outside')
    gd.git(draft, 'revert', '--no-edit', 'HEAD')
    (draft/rel/'phase.md').write_text('phase')
    gd.closeout(draft, rel, 'handoff', 'phase', [], True)
    with pytest.raises(TaskError, match='范围外'):
        gd.integrate(docs, rel, 'task/T-1', [])
