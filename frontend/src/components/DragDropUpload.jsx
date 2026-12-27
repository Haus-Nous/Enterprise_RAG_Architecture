import { useState, useCallback, useRef } from 'react';
import { UploadCloud, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { uploadDocument } from '../lib/api';
import './DragDropUpload.css';

const VALID_EXTENSIONS = ['.pdf', '.md', '.pptx'];
const MAX_FILE_BYTES = 25 * 1024 * 1024;

const DragDropUpload = ({ onUploadSuccess, mode = 'live', onDemoUpload }) => {
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState(null); // { type: 'success' | 'error' | 'info', message: string }
  const fileInputRef = useRef(null);

  const uploadFile = useCallback(
    async (file) => {
      const lowerName = file.name.toLowerCase();
      const isExtensionValid = VALID_EXTENSIONS.some((ext) => lowerName.endsWith(ext));

      if (!isExtensionValid) {
        setStatus({
          type: 'error',
          message: 'Supported formats: .pdf, .md, and .pptx.',
        });
        return;
      }

      if (file.size === 0) {
        setStatus({ type: 'error', message: 'Selected file is empty.' });
        return;
      }

      if (file.size > MAX_FILE_BYTES) {
        setStatus({ type: 'error', message: 'File exceeds the 25 MB limit.' });
        return;
      }

      if (mode === 'demo') {
        setUploading(true);
        setStatus(null);
        setTimeout(() => {
          setUploading(false);
          setStatus({
            type: 'info',
            message: `${file.name} staged locally (connect Live API to embed into ChromaDB).`,
          });
          if (onDemoUpload) {
            onDemoUpload(file);
          }
          setTimeout(() => setStatus(null), 5000);
        }, 550);
        return;
      }

      setUploading(true);
      setStatus(null);

      try {
        const result = await uploadDocument(file);
        setStatus({
          type: 'success',
          message: `${result.filename || file.name} uploaded — syncing index…`,
        });

        if (onUploadSuccess) {
          await onUploadSuccess(result);
        }

        setTimeout(() => setStatus(null), 4000);
      } catch (err) {
        setStatus({
          type: 'error',
          message: err.message || 'Failed to upload document to the FastAPI server.',
        });
      } finally {
        setUploading(false);
      }
    },
    [mode, onDemoUpload, onUploadSuccess]
  );

  const handleDragOver = useCallback((e) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    async (e) => {
      e.preventDefault();
      setIsDragging(false);
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      await uploadFile(file);
    },
    [uploadFile]
  );

  const handleFileInput = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await uploadFile(file);
    e.target.value = '';
  };

  return (
    <div className="upload-container">
      <div
        role="button"
        tabIndex={0}
        aria-label="Upload PDF, Markdown, or PPTX document"
        className={`drop-zone ${isDragging ? 'dragging' : ''} ${uploading ? 'uploading' : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => !uploading && fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !uploading) {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          className="file-input-hidden"
          accept=".pdf,.md,.pptx"
          onChange={handleFileInput}
        />

        {uploading ? (
          <div className="upload-state uploading">
            <Loader2 size={20} className="spin-icon" />
            <p>{mode === 'demo' ? 'Staging sample file…' : 'Uploading to API…'}</p>
          </div>
        ) : status?.type === 'success' ? (
          <div className="upload-state success">
            <CheckCircle2 size={20} />
            <p>{status.message}</p>
          </div>
        ) : (
          <div className="upload-state idle">
            <UploadCloud size={20} className="upload-icon" />
            <div>
              <p className="upload-text">Drop file or click to browse</p>
              <span className="upload-hint">.pdf · .md · .pptx (max 25 MB)</span>
            </div>
          </div>
        )}
      </div>

      {status && status.type !== 'success' && (
        <div className={`upload-feedback ${status.type}`}>
          <AlertCircle size={13} />
          <span>{status.message}</span>
        </div>
      )}
    </div>
  );
};

export default DragDropUpload;
