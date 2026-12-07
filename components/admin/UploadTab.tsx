'use client'

import { useState, type ChangeEvent } from 'react'
import { isApplication, type AdminRace } from '@/lib/admin-races'

export default function UploadTab({
  races,
  onUploaded,
}: {
  races: AdminRace[]
  onUploaded: () => void
}) {
  const [replace, setReplace] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const onUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    setMessage(null)
    let json: unknown
    try {
      json = JSON.parse(await file.text())
    } catch {
      setMessage('오류: 올바른 JSON 파일이 아닙니다.')
      return
    }

    if (replace) {
      if (!Array.isArray(json)) {
        setMessage('오류: JSON 배열 형태여야 합니다.')
        return
      }
      const fileSlugs = new Set(json.map((item) => String(item?.slug)))
      const collected = races.filter((race) => !isApplication(race))
      const removed = collected.filter((race) => !fileSlugs.has(race.slug)).length
      const ok = window.confirm(
        `기존 수집 데이터 ${collected.length}건을 이 파일(${json.length}건)로 전체 교체합니다.\n\n` +
          `- 파일에 없는 대회 ${removed}건이 삭제됩니다.\n` +
          `- 추천·숨김·코스설명·난이도·팁·후기 설정이 모두 초기화됩니다.\n` +
          `- 문의하기로 접수된 신청 대회는 그대로 남습니다.\n\n되돌릴 수 없습니다. 진행할까요?`,
      )
      if (!ok) return
    }

    setUploading(true)
    try {
      const res = await fetch('/api/admin/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(replace ? { mode: 'replace', races: json } : json),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || '업로드 실패')
      setMessage(
        replace
          ? `전체 교체 완료: ${data.count}건 등록, ${data.deleted}건 삭제`
          : `${data.count}건 등록/수정 완료`,
      )
      setReplace(false)
      onUploaded()
    } catch (err) {
      setMessage(err instanceof Error ? `오류: ${err.message}` : '업로드에 실패했습니다.')
    } finally {
      setUploading(false)
    }
  }

  return (
    <section className="admin-section">
      <p>
        slug, 대회명, 날짜는 필수입니다. 그 외 허용 필드: 집결, 종목배열, 지역, 장소, 주최, 접수시작,
        접수마감, 홈페이지, 이메일, 전화, 소개내용, 상세링크. 새로 추가된 대회는 바로 공개됩니다.
      </p>
      <label className="admin-replace-option">
        <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
        <span>
          <strong>기존 수집 데이터를 이 파일로 전체 교체</strong>
          <small>
            체크하지 않으면 같은 slug만 덮어쓰고 나머지는 그대로 둡니다. 체크하면 기존 수집 데이터를 모두
            지우고 이 파일 내용만 남깁니다(추천·숨김 등 설정 초기화, 신청 대회는 유지).
          </small>
        </span>
      </label>
      <input type="file" accept="application/json" onChange={onUpload} disabled={uploading} />
      {uploading && <p>업로드 중...</p>}
      {message && <p className="admin-upload-message">{message}</p>}
    </section>
  )
}
