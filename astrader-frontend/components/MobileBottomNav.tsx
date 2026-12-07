'use client'

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Home, Star, TrendingUp, Clock, User, BarChart2 } from "lucide-react"
import { NAV_ITEMS } from "@/lib/constants"

const iconMap = {
    Home: Home,
    Star: Star,
    TrendingUp: TrendingUp,
    BarChart2: BarChart2,
    Clock: Clock,
    User: User,
}

const MobileBottomNav = () => {
    const pathname = usePathname()

    const isActive = (path: string) => {
        if (path === '/') return pathname === '/'
        return pathname.startsWith(path)
    }

    // Hide on auth pages
    if (pathname.startsWith('/sign-in') || pathname.startsWith('/sign-up')) {
        return null
    }

    return (
        <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-gray-800 border-t border-gray-600 z-50">
            <div className="flex items-center justify-around h-16 px-2">
                {NAV_ITEMS.map(({ href, label, icon }) => {
                    const Icon = iconMap[icon as keyof typeof iconMap]
                    const active = isActive(href)

                    return (
                        <Link
                            key={href}
                            href={href}
                            className={`flex flex-col items-center justify-center flex-1 h-full gap-1 transition-colors ${
                                active
                                    ? 'text-yellow-400'
                                    : 'text-gray-400 hover:text-gray-100'
                            }`}
                        >
                            <Icon className="w-5 h-5" />
                            <span className="text-xs font-medium">{label}</span>
                        </Link>
                    )
                })}
            </div>
        </nav>
    )
}

export default MobileBottomNav
