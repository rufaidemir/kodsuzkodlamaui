// Artifact'teki satır içi SVG sembollerinin react-bootstrap-icons karşılıkları (adlar artifact'teki `i-*` kimlikleri).
import type { CSSProperties, ComponentType } from 'react'
import {
  ArrowClockwise, ArrowCounterclockwise, ArrowLeft, Box, BoxArrowRight, Calculator, ChevronDown, Code, Copy, Dash, Eye, FileEarmarkCode, Folder2Open, Fonts, Fullscreen, Hash, Image,
  Check, Collection, Database, Lightning, ListUl, Moon, Pencil, PlayFill, Plus, Sliders, Trash, X,
} from 'react-bootstrap-icons'

const MAP: Record<string, ComponentType<{ className?: string; style?: CSSProperties }>> = {
  sl: Sliders, x: X, plus: Plus, box: Box, bolt: Lightning, arrow: ArrowLeft, code: Code, moon: Moon, text: Fonts, hash: Hash, float: Calculator,
  eye: Eye, play: PlayFill, copy: Copy, chev: ChevronDown, exit: BoxArrowRight, undo: ArrowCounterclockwise, redo: ArrowClockwise,
  fit: Fullscreen, minus: Dash, trash: Trash, list: ListUl, folder: Folder2Open, file: FileEarmarkCode, pen: Pencil, check: Check, group: Collection, data: Database, image: Image,
}

export function I({ n, cls = '', style }: { n: string; cls?: string; style?: CSSProperties }) {
  const C = MAP[n] ?? X
  return <C className={('mm-i ' + cls).trim()} style={style} />
}
