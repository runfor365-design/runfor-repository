import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { revalidateRacePages } from '@/lib/revalidate-races'

const REQUIRED_FIELDS = ['slug', '대회명', '날짜'] as const
const ALLOWED_FIELDS = [
  'slug',
  '대회명',
  '날짜',
  '집결',
  '종목배열',
  '지역',
  '장소',
  '주최',
  '접수시작',
  '접수마감',
  '홈페이지',
  '이메일',
  '전화',
  '소개내용',
  '상세링크',
] as const

const BATCH_SIZE = 200

/** 전체 교체 때 관리자 설정값(추천·숨김·코스 노트)을 초기화하고 바로 공개한다. */
const RESET_FIELDS = {
  추천여부: false,
  숨김여부: false,
  공개여부: true,
  코스설명: null,
  난이도: null,
  후기: null,
  팁: null,
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: '로그인이 필요합니다.' }, { status: 401 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '올바른 JSON 파일이 아닙니다.' }, { status: 400 })
  }

  // 기본은 추가/덮어쓰기. { mode: 'replace', races: [...] }로 오면 수집 데이터 전체 교체.
  const replace =
    !Array.isArray(body) && (body as { mode?: unknown })?.mode === 'replace'
  const list = replace ? (body as { races?: unknown }).races : body

  if (!Array.isArray(list) || list.length === 0) {
    return NextResponse.json({ error: 'JSON 배열(1건 이상) 형태여야 합니다.' }, { status: 400 })
  }

  const rows: Record<string, unknown>[] = []
  const seenSlugs = new Set<string>()
  for (const [index, item] of list.entries()) {
    if (typeof item !== 'object' || item === null) {
      return NextResponse.json({ error: `${index + 1}번째 항목이 객체가 아닙니다.` }, { status: 400 })
    }
    const record = item as Record<string, unknown>

    for (const field of REQUIRED_FIELDS) {
      if (!record[field]) {
        return NextResponse.json(
          { error: `${index + 1}번째 항목에 필수 필드(${field})가 없습니다.` },
          { status: 400 },
        )
      }
    }
    if (typeof record.날짜 === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(record.날짜)) {
      return NextResponse.json(
        { error: `${index + 1}번째 항목의 날짜는 YYYY-MM-DD 형식이어야 합니다.` },
        { status: 400 },
      )
    }
    if (record.종목배열 !== undefined && !Array.isArray(record.종목배열)) {
      return NextResponse.json(
        { error: `${index + 1}번째 항목의 종목배열은 배열이어야 합니다.` },
        { status: 400 },
      )
    }

    // 한 파일 안에 같은 slug가 두 번 있으면 upsert가 실패하므로 처음 것만 쓴다.
    const slug = String(record.slug)
    if (seenSlugs.has(slug)) continue
    seenSlugs.add(slug)

    const row: Record<string, unknown> = replace ? { ...RESET_FIELDS } : {}
    for (const field of ALLOWED_FIELDS) {
      // 수집 데이터의 빈 문자열("")은 날짜 컬럼에 들어가지 않으므로 비어 있음(null)으로 저장한다.
      if (record[field] !== undefined) row[field] = record[field] === '' ? null : record[field]
      else if (replace) row[field] = field === '종목배열' ? [] : null
    }
    rows.push(row)
  }

  const admin = createAdminClient()
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const { error } = await admin
      .from('races')
      .upsert(rows.slice(i, i + BATCH_SIZE), { onConflict: 'slug' })
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const stale: string[] = []
  if (replace) {
    // 새 파일을 먼저 넣은 뒤, 파일에 없는 기존 수집 데이터만 지운다.
    // 결과는 "전부 삭제 후 새로 입력"과 같지만, 중간에 실패해도 사이트가 비지 않는다.
    // 문의하기로 접수된 신청(apply-…)은 교체 대상이 아니다.
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin
        .from('races')
        .select('slug')
        .not('slug', 'like', 'apply-%')
        .range(from, from + 999)
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      for (const { slug } of data) if (!seenSlugs.has(slug)) stale.push(slug)
      if (data.length < 1000) break
    }
    for (let i = 0; i < stale.length; i += BATCH_SIZE) {
      const { error } = await admin
        .from('races')
        .delete()
        .in('slug', stale.slice(i, i + BATCH_SIZE))
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    }
  }

  revalidateRacePages([...seenSlugs, ...stale])
  return NextResponse.json({ ok: true, count: rows.length, deleted: stale.length })
}
