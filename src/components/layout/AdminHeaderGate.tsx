"use client"

import { usePathname } from "next/navigation"
import Header from "./Header"

/** 试卷审核工作台不要站点顶部导航（和做题页面一样，只保留页面自己的顶部栏） */
const HIDDEN_PATTERNS = [/^\/admin\/papers\/reviews\/[^/]+$/]

export default function AdminHeaderGate() {
  const pathname = usePathname()
  if (HIDDEN_PATTERNS.some((p) => p.test(pathname || ""))) return null
  return <Header />
}
