import Link from "next/link";
import Image from "next/image";
import NavItems from "@/components/NavItems";
import UserDropdown from "@/components/UserDropdown";
import SearchCommand from "@/components/SearchCommand";
import LiveBalance from "@/components/LiveBalance";
import NotificationBell from "@/components/NotificationBell";
import RequestStatusBox from "@/components/RequestStatusBox";
import {searchStocks} from "@/lib/actions/finnhub.actions";

const Header = async ({ user }: { user: User }) => {
    const initialStocks = await searchStocks();

    return (
        <header className="sticky top-0 header z-40">
            <div className="w-full flex items-center justify-between px-3 sm:px-6 lg:px-8 text-gray-500">
                {/* Logo */}
                <Link href="/" className="shrink-0 flex items-center">
                    <Image src="/assets/icons/logo.svg" alt="Signalist logo" width={140} height={32} className="h-7 md:h-8 w-auto cursor-pointer" />
                </Link>

                {/* Desktop Nav - Centered */}
                <nav className="hidden md:flex absolute left-1/2 -translate-x-1/2 items-center">
                    <NavItems />
                </nav>

                {/* Right actions */}
                <div className="flex items-center gap-2 sm:gap-4 lg:gap-5">
                    {/* Desktop-only items */}
                    <div className="hidden md:flex items-center gap-4 lg:gap-5">
                        <SearchCommand
                            renderAs="icon"
                            label="Search"
                            initialStocks={initialStocks}
                        />
                        <RequestStatusBox />
                    </div>
                    <NotificationBell />
                    <LiveBalance />
                    <UserDropdown user={user} />
                </div>
            </div>
        </header>
    )
}
export default Header
