import { useRef } from 'react'
import { Button, CircularProgress, alpha } from '@mui/material'
import { UploadFileRounded } from '@mui/icons-material'
import { AnimatePresence } from 'framer-motion'
import { tokens } from '@/theme'
import { useDocumentImport } from '@/hooks/useDocumentImport'
import DocumentImportModal from './DocumentImportModal'

export default function DocumentUploadButton() {
  const inputRef = useRef(null)
  const {
    loading, extracted, fileName,
    importFile, confirmImport, reset,
  } = useDocumentImport()

  const handleChange = (e) => {
    const file = e.target.files?.[0]
    if (file) importFile(file)
    // Reset input so the same file can be re-selected
    e.target.value = ''
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,.txt,.doc,.docx"
        style={{ display: 'none' }}
        onChange={handleChange}
      />

      <Button
        variant="outlined"
        size="small"
        disabled={loading}
        onClick={() => inputRef.current?.click()}
        startIcon={
          loading
            ? <CircularProgress size={13} sx={{ color: tokens.gold[400] }} />
            : <UploadFileRounded />
        }
        sx={{
          borderColor: alpha(tokens.gold[400], 0.3),
          color: tokens.text.secondary,
          '&:hover': {
            borderColor: alpha(tokens.gold[400], 0.6),
            color: tokens.gold[400],
            background: alpha(tokens.gold[400], 0.06),
          },
        }}
      >
        {loading ? 'Analyzing…' : 'Import from Doc'}
      </Button>

      <AnimatePresence>
        {extracted && (
          <DocumentImportModal
            extracted={extracted}
            fileName={fileName}
            onConfirm={confirmImport}
            onClose={reset}
          />
        )}
      </AnimatePresence>
    </>
  )
}
