import { readFile, stat } from 'fs/promises'
import { extname } from 'path'
import { KNOWLEDGE_EXTENSIONS } from '../shared/knowledge'

/**
 * Text out of an imported 资料库 file. The parsers are loaded on first use, so
 * they cost nothing at startup. Every failure is an Error whose message is
 * shown to the user as is.
 */

/** Past this a file is almost certainly not what the user meant to bring */
const MAX_FILE_BYTES = 30 * 1024 * 1024
/** Past this the text would not fit any model's context next to the question */
const MAX_TEXT_CHARS = 200_000

export async function extractFileText(filePath: string): Promise<string> {
  const ext = extname(filePath).slice(1).toLowerCase()
  if (ext === 'doc')
    throw new Error('Legacy .doc files are not supported; please save as .docx in Word and re-import')
  if (!KNOWLEDGE_EXTENSIONS.includes(ext)) {
    throw new Error(
      'Unsupported file type; you can import PDF, Word (.docx), Markdown, and TXT files'
    )
  }

  const info = await stat(filePath).catch(() => null)
  if (!info?.isFile()) throw new Error('File not found; it may have been moved or deleted')
  if (info.size > MAX_FILE_BYTES)
    throw new Error('File exceeds 30MB; please import only the needed sections')

  const buffer = await readFile(filePath)
  let text: string
  if (ext === 'pdf') text = await readPdf(buffer)
  else if (ext === 'docx') text = await readDocx(buffer)
  else text = decodeText(buffer)

  text = normalizeText(text)
  if (!text) {
    throw new Error(
      ext === 'pdf'
        ? 'No text extracted (the PDF may be scanned/image-only); please copy the text and use New Text'
        : 'No text extracted from file'
    )
  }
  if (text.length > MAX_TEXT_CHARS) {
    throw new Error(
      `Text is too long (~${Math.round(text.length / 1000)}k characters); please import only what is needed`
    )
  }
  return text
}

async function readPdf(buffer: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import('unpdf')
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer))
    const { text } = await extractText(pdf, { mergePages: false })
    return text.join('\n\n')
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') {
      throw new Error('This PDF is password-protected; please remove the password before importing')
    }
    throw new Error('Failed to parse PDF; the file may be corrupted')
  }
}

async function readDocx(buffer: Buffer): Promise<string> {
  const { default: mammoth } = await import('mammoth')
  try {
    const { value } = await mammoth.extractRawText({ buffer })
    return value
  } catch {
    throw new Error('Failed to parse Word file; it may be corrupted or not a valid .docx file')
  }
}

/**
 * Plain text in whatever encoding the file was saved in: UTF-8 (with or without
 * a BOM), UTF-16 with a BOM (Notepad's 「Unicode」), else GBK — what older
 * Chinese Windows tools write
 */
export function decodeText(buffer: Buffer): string {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer)
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer)
  try {
    // Strips a UTF-8 BOM by itself
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder('gb18030').decode(buffer)
  }
}

/**
 * One newline style, no trailing spaces, at most one blank line in a row. PDF
 * fonts often map characters to their Kangxi radical look-alikes (「⼩」 U+2F29
 * for 「小」), which read as other characters to a model; NFKC maps them back.
 */
export function normalizeText(text: string): string {
  return text
    .replace(/[\u2f00-\u2fdf]/g, (radical) => radical.normalize('NFKC'))
    .replace(/\r\n?/g, '\n')
    .replaceAll('\0', '')
    .replace(/[ \t\u00a0\u3000]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
