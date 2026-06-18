import React, { useState, useCallback } from 'react';
import { Sender } from '@ant-design/x';

interface InputAreaProps {
  onSend: (text: string) => void;
  disabled: boolean;
}

const InputArea: React.FC<InputAreaProps> = ({ onSend, disabled }) => {
  const [value, setValue] = useState('');

  const handleSubmit = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || disabled) return;
      onSend(trimmed);
      setValue('');
    },
    [onSend, disabled],
  );

  return (
    <div className="input-area">
      <Sender
        value={value}
        onChange={setValue}
        onSubmit={handleSubmit}
        placeholder="Ask mini-claude... (use @file.ts to reference code)"
        // disabled={disabled}
        loading={disabled}
        style={{ flex: 1 }}
      />
    </div>
  );
};

export default InputArea;
