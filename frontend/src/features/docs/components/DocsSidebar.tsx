import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "../../../components/ui/sidebar";
import { cn } from "../../../lib/utils";
import { DOC_NAV, DOC_PAGES } from "../constants";

interface DocsSidebarProps {
  /** Slug of the currently active page — used to highlight the active nav item. */
  currentSlug: string;
  /** Callback to navigate to a different doc page by slug. */
  onNavigate: (slug: string) => void;
}

/** Desktop-only sticky sidebar with section headers and page links. Hidden below `lg` breakpoint. */
export const DocsSidebar: React.FC<DocsSidebarProps> = ({ currentSlug, onNavigate }) => {
  return (
    <Sidebar
      collapsible="none"
      aria-label="Documentation navigation"
      className="sticky top-24 hidden h-[calc(100vh-6rem)] w-72.5! shrink-0 self-start border-r border-white/10
        bg-[#050505]
        lg:flex xl:w-77.5!"
    >
      <SidebarContent className="custom-scrollbar h-full overflow-y-auto px-2 pt-8 pb-6">
        <p
          className={cn(
            "site-subheader-font mb-3 px-2 text-[10px] font-semibold",
            "tracking-[0.14em] text-white/55 uppercase",
          )}
        >
          Documentation
        </p>

        <SidebarGroup className="p-0">
          <SidebarMenu className="gap-0">
            {DOC_NAV.map((item) => {
              if (item.isHeader) {
                return (
                  <SidebarGroupLabel
                    key={item.id}
                    className={cn(
                      [
                        "site-subheader-font mb-1.5 h-auto px-2 text-[10px] font-semibold tracking-[0.12em]",
                        "text-white/90 uppercase",
                      ].join(" "),
                      item.id === "using-qualty" ? "mt-0" : "mt-8",
                    )}
                  >
                    {item.title}
                  </SidebarGroupLabel>
                );
              }

              const isAvailable = Boolean(DOC_PAGES[item.slug]);
              const isActive = currentSlug === item.slug;

              return (
                <SidebarMenuItem key={item.id}>
                  <SidebarMenuButton
                    type="button"
                    isActive={isActive}
                    aria-current={isActive ? "page" : undefined}
                    disabled={!isAvailable}
                    onClick={() => {
                      if (isAvailable) onNavigate(item.slug);
                    }}
                    className={cn(
                      [
                        "site-body-font mx-2 h-auto min-h-10 w-[calc(100%-1rem)] cursor-pointer justify-start",
                        "rounded-md px-2 py-1 text-left text-[14px]",
                        "leading-[1.24] font-normal transition-colors focus-visible:ring-2",
                        "focus-visible:ring-purple-300/60 data-[active=true]:bg-purple-500/12",
                        "data-[active=true]:font-normal data-[active=true]:text-purple-200",
                        "data-[active=true]:hover:bg-purple-500/16",
                        "active:bg-purple-500/14 active:text-purple-100 data-[active=true]:hover:text-purple-100",
                      ].join(" "),
                      item.id === "qualty-token" && "mb-8",
                      !isActive && isAvailable && "text-white/56 hover:bg-white/6 hover:text-white/82",
                      !isAvailable && "cursor-not-allowed text-white/28 hover:bg-transparent hover:text-white/28",
                    )}
                  >
                    {item.title}
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
};
