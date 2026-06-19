import React, { useState } from 'react';
import {
  LoadingOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import type { ToolCallUI } from '../App';

interface ToolCallCardProps {
  toolCall: ToolCallUI;
  onConfirm?: (approved: boolean) => void;
}

const TOOL_LABELS: Record<string, string> = {
  read_file: 'Reading file',
  search_code: 'Searching code',
  list_directory: 'Listing directory',
  write_file: 'Writing file',
  execute_command: 'Executing command',
};

function toolLabel(name: string): string {
  return TOOL_LABELS[name] || name;
}

function targetSummary(args: Record<string, unknown>): string {
  const target = args.filePath || args.pattern || args.dirPath || args.command;
  return target ? String(target) : '';
}

const ToolCallCard: React.FC<ToolCallCardProps> = ({ toolCall, onConfirm }) => {
  const [expanded, setExpanded] = useState(false);

  const icon = () => {
    switch (toolCall.status) {
      case 'running':
      case 'pending':
        return <LoadingOutlined spin style={{ color: 'var(--accent)' }} />;
      case 'done':
        return <CheckCircleOutlined style={{ color: '#22c55e' }} />;
      case 'error':
        return <CloseCircleOutlined style={{ color: 'var(--error)' }} />;
      case 'awaiting_confirm':
        return <ToolOutlined style={{ color: '#f59e0b' }} />;
    }
  };

  return (
    <div className={`tool-call-card tool-call-card--${toolCall.status}`}>
      <div
        className="tool-call-card__header"
        onClick={() => setExpanded(!expanded)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && setExpanded(!expanded)}
      >
        {icon()}
        <span className="tool-call-card__label">{toolLabel(toolCall.toolName)}</span>
        <span className="tool-call-card__target">{targetSummary(toolCall.args)}</span>
        <span className="tool-call-card__chevron">{expanded ? '▾' : '▸'}</span>
      </div>

      {expanded && (
        <div className="tool-call-card__body">
          <div className="tool-call-card__args">
            {Object.entries(toolCall.args).map(([k, v]) => (
              <div key={k} className="tool-call-card__arg">
                <code>{k}</code>: {String(v).slice(0, 200)}
              </div>
            ))}
          </div>
          {toolCall.result && (
            <pre className="tool-call-card__result">{toolCall.result.slice(0, 1000)}</pre>
          )}
        </div>
      )}

      {toolCall.status === 'awaiting_confirm' && onConfirm && (
        <div className="tool-call-card__actions">
          <button
            className="tool-call-card__btn tool-call-card__btn--confirm"
            onClick={() => onConfirm(true)}
          >
            Confirm
          </button>
          <button
            className="tool-call-card__btn tool-call-card__btn--reject"
            onClick={() => onConfirm(false)}
          >
            Reject
          </button>
        </div>
      )}
    </div>
  );
};

export default ToolCallCard;
