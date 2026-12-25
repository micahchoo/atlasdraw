import { useState, useEffect } from "react";
import clsx from "clsx";

import { capitalizeString } from "@atlasdraw/common";

import { trackEvent } from "../analytics";

import { t } from "../i18n";

import { isHandToolActive } from "../appState";

import { HandButton } from "./HandButton";
import { ToolButton } from "./ToolButton";
import DropdownMenu from "./dropdownMenu/DropdownMenu";
import { ToolPopover } from "./ToolPopover";

import {
  SelectionIcon,
  FreedrawIcon,
  EraserIcon,
  RectangleIcon,
  ArrowIcon,
  extraToolsIcon,
  DiamondIcon,
  EllipseIcon,
  LineIcon,
  TextIcon,
  ImageIcon,
  LassoIcon,
} from "./icons";

import "./ToolIcon.scss";
import "./MobileToolBar.scss";

import type { AppClassProperties, ToolType, UIAppState } from "../types";

const SHAPE_TOOLS = [
  {
    type: "rectangle",
    icon: RectangleIcon,
    title: capitalizeString(t("toolBar.rectangle")),
  },
  {
    type: "diamond",
    icon: DiamondIcon,
    title: capitalizeString(t("toolBar.diamond")),
  },
  {
    type: "ellipse",
    icon: EllipseIcon,
    title: capitalizeString(t("toolBar.ellipse")),
  },
] as const;

const SELECTION_TOOLS = [
  {
    type: "selection",
    icon: SelectionIcon,
    title: capitalizeString(t("toolBar.selection")),
  },
  {
    type: "lasso",
    icon: LassoIcon,
    title: capitalizeString(t("toolBar.lasso")),
  },
] as const;

const LINEAR_ELEMENT_TOOLS = [
  {
    type: "arrow",
    icon: ArrowIcon,
    title: capitalizeString(t("toolBar.arrow")),
  },
  { type: "line", icon: LineIcon, title: capitalizeString(t("toolBar.line")) },
] as const;

/**
 * The tools a narrow phone moves to the overflow menu, the one it keeps
 * longest first. Hand, selection, the host's extras and the arrow or line
 * always stay on the bar.
 */
const COLLAPSIBLE_TOOLS = [
  [
    {
      type: "freedraw",
      icon: FreedrawIcon,
      title: capitalizeString(t("toolBar.freedraw")),
    },
  ],
  SHAPE_TOOLS,
  [
    {
      type: "text",
      icon: TextIcon,
      title: capitalizeString(t("toolBar.text")),
    },
  ],
  [
    {
      type: "eraser",
      icon: EraserIcon,
      title: capitalizeString(t("toolBar.eraser")),
    },
  ],
  [
    {
      type: "image",
      icon: ImageIcon,
      title: capitalizeString(t("toolBar.image")),
    },
  ],
] as const;

/** One tool's width on the bar: a finger's (MobileToolBar.scss). */
const TOOL_SIZE = 40;

type MobileToolBarProps = {
  app: AppClassProperties;
  onHandToolToggle: () => void;
  setAppState: React.Component<any, UIAppState>["setState"];
  /** The host's own tool, one TOOL_SIZE button (`renderToolbarExtras`). */
  extras?: React.ReactNode;
  /** The host's tools for the overflow menu, as menu items. */
  menuExtras?: React.ReactNode;
};

export const MobileToolBar = ({
  app,
  onHandToolToggle,
  setAppState,
  extras,
  menuExtras,
}: MobileToolBarProps) => {
  const activeTool = app.state.activeTool;
  const [isOtherShapesMenuOpen, setIsOtherShapesMenuOpen] = useState(false);
  const [lastActiveGenericShape, setLastActiveGenericShape] = useState<
    "rectangle" | "diamond" | "ellipse"
  >("rectangle");
  const [lastActiveLinearElement, setLastActiveLinearElement] = useState<
    "arrow" | "line"
  >("arrow");

  // keep lastActiveGenericShape in sync with active tool if user switches via other UI
  useEffect(() => {
    if (
      activeTool.type === "rectangle" ||
      activeTool.type === "diamond" ||
      activeTool.type === "ellipse"
    ) {
      setLastActiveGenericShape(activeTool.type);
    }
  }, [activeTool.type]);

  // keep lastActiveLinearElement in sync with active tool if user switches via other UI
  useEffect(() => {
    if (activeTool.type === "arrow" || activeTool.type === "line") {
      setLastActiveLinearElement(activeTool.type);
    }
  }, [activeTool.type]);

  const handleToolChange = (toolType: string, pointerType?: string) => {
    if (app.state.activeTool.type !== toolType) {
      trackEvent("toolbar", toolType, "ui");
    }

    if (toolType === "selection") {
      if (app.state.activeTool.type === "selection") {
        // Toggle selection tool behavior if needed
      } else {
        app.setActiveTool({ type: "selection" });
      }
    } else {
      app.setActiveTool({ type: toolType as ToolType });
    }
  };

  const [toolbarWidth, setToolbarWidth] = useState(0);

  const alwaysShown = extras ? 4 : 3;
  const room = Math.floor(toolbarWidth / TOOL_SIZE) - alwaysShown;
  const hasMenu = !!menuExtras || room < COLLAPSIBLE_TOOLS.length;
  // The menu's own button takes the room of one tool.
  const shownCount = Math.max(0, hasMenu ? room - 1 : room);
  const shown = new Set<string>(
    COLLAPSIBLE_TOOLS.slice(0, shownCount).flatMap((tools) =>
      tools.map((tool) => tool.type),
    ),
  );
  const extraTools = COLLAPSIBLE_TOOLS.slice(shownCount).flatMap((tools) => [
    ...tools,
  ]);
  const selectedExtraTool = extraTools.find(
    (tool) => tool.type === activeTool.type,
  );

  return (
    <div
      className="mobile-toolbar"
      ref={(div) => {
        if (div) {
          setToolbarWidth(div.getBoundingClientRect().width);
        }
      }}
    >
      {/* Hand Tool */}
      <HandButton
        checked={isHandToolActive(app.state)}
        onChange={onHandToolToggle}
        title={t("toolBar.hand")}
        isMobile
      />

      {/* Selection Tool */}
      <ToolPopover
        app={app}
        options={SELECTION_TOOLS}
        activeTool={activeTool}
        defaultOption={app.state.preferredSelectionTool.type}
        namePrefix="selectionType"
        title={capitalizeString(t("toolBar.selection"))}
        data-testid="toolbar-selection"
        onToolChange={(type: string) => {
          if (type === "selection" || type === "lasso") {
            app.setActiveTool({ type });
            setAppState({
              preferredSelectionTool: { type, initialized: true },
            });
          }
        }}
        displayedOption={
          SELECTION_TOOLS.find(
            (tool) => tool.type === app.state.preferredSelectionTool.type,
          ) || SELECTION_TOOLS[0]
        }
      />

      {extras}

      {/* Free Draw */}
      {shown.has("freedraw") && (
        <ToolButton
          className={clsx({
            active: activeTool.type === "freedraw",
          })}
          type="radio"
          icon={FreedrawIcon}
          checked={activeTool.type === "freedraw"}
          name="editor-current-shape"
          title={`${capitalizeString(t("toolBar.freedraw"))}`}
          aria-label={capitalizeString(t("toolBar.freedraw"))}
          data-testid="toolbar-freedraw"
          onChange={() => handleToolChange("freedraw")}
        />
      )}

      {/* Rectangle */}
      {shown.has("rectangle") && (
        <ToolPopover
          app={app}
          options={SHAPE_TOOLS}
          activeTool={activeTool}
          defaultOption={lastActiveGenericShape}
          namePrefix="shapeType"
          title={capitalizeString(
            t(
              lastActiveGenericShape === "rectangle"
                ? "toolBar.rectangle"
                : lastActiveGenericShape === "diamond"
                ? "toolBar.diamond"
                : lastActiveGenericShape === "ellipse"
                ? "toolBar.ellipse"
                : "toolBar.rectangle",
            ),
          )}
          data-testid="toolbar-rectangle"
          onToolChange={(type: string) => {
            if (
              type === "rectangle" ||
              type === "diamond" ||
              type === "ellipse"
            ) {
              setLastActiveGenericShape(type);
              app.setActiveTool({ type });
            }
          }}
          displayedOption={
            SHAPE_TOOLS.find((tool) => tool.type === lastActiveGenericShape) ||
            SHAPE_TOOLS[0]
          }
        />
      )}

      {/* Arrow/Line */}
      <ToolPopover
        app={app}
        options={LINEAR_ELEMENT_TOOLS}
        activeTool={activeTool}
        defaultOption={lastActiveLinearElement}
        namePrefix="linearElementType"
        title={capitalizeString(
          t(
            lastActiveLinearElement === "arrow"
              ? "toolBar.arrow"
              : "toolBar.line",
          ),
        )}
        data-testid="toolbar-arrow"
        fillable={true}
        onToolChange={(type: string) => {
          if (type === "arrow" || type === "line") {
            setLastActiveLinearElement(type);
            app.setActiveTool({ type });
          }
        }}
        displayedOption={
          LINEAR_ELEMENT_TOOLS.find(
            (tool) => tool.type === lastActiveLinearElement,
          ) || LINEAR_ELEMENT_TOOLS[0]
        }
      />

      {/* Text Tool */}
      {shown.has("text") && (
        <ToolButton
          className={clsx({
            active: activeTool.type === "text",
          })}
          type="radio"
          icon={TextIcon}
          checked={activeTool.type === "text"}
          name="editor-current-shape"
          title={`${capitalizeString(t("toolBar.text"))}`}
          aria-label={capitalizeString(t("toolBar.text"))}
          data-testid="toolbar-text"
          onChange={() => handleToolChange("text")}
        />
      )}

      {/* Eraser */}
      {shown.has("eraser") && (
        <ToolButton
          className={clsx({
            active: activeTool.type === "eraser",
          })}
          type="radio"
          icon={EraserIcon}
          checked={activeTool.type === "eraser"}
          name="editor-current-shape"
          title={`${capitalizeString(t("toolBar.eraser"))}`}
          aria-label={capitalizeString(t("toolBar.eraser"))}
          data-testid="toolbar-eraser"
          onChange={() => handleToolChange("eraser")}
        />
      )}

      {/* Image */}
      {shown.has("image") && (
        <ToolButton
          className={clsx({
            active: activeTool.type === "image",
          })}
          type="radio"
          icon={ImageIcon}
          checked={activeTool.type === "image"}
          name="editor-current-shape"
          title={`${capitalizeString(t("toolBar.image"))}`}
          aria-label={capitalizeString(t("toolBar.image"))}
          data-testid="toolbar-image"
          onChange={() => handleToolChange("image")}
        />
      )}

      {/* Other Shapes */}
      {hasMenu && (
        <DropdownMenu open={isOtherShapesMenuOpen}>
          <DropdownMenu.Trigger
            className={clsx(
              "App-toolbar__extra-tools-trigger App-toolbar__extra-tools-trigger--mobile",
              {
                "App-toolbar__extra-tools-trigger--selected":
                  !!selectedExtraTool || isOtherShapesMenuOpen,
              },
            )}
            onToggle={() => {
              setIsOtherShapesMenuOpen(!isOtherShapesMenuOpen);
              setAppState({ openMenu: null, openPopup: null });
            }}
            title={t("toolBar.extraTools")}
            style={{
              width: TOOL_SIZE,
              height: TOOL_SIZE,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {selectedExtraTool?.icon ?? extraToolsIcon}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content
            onClickOutside={() => setIsOtherShapesMenuOpen(false)}
            onSelect={() => setIsOtherShapesMenuOpen(false)}
            className="App-toolbar__extra-tools-dropdown"
            align="end"
          >
            {extraTools.map(({ type, icon, title }) => (
              <DropdownMenu.Item
                key={type}
                onSelect={() => handleToolChange(type)}
                icon={icon}
                data-testid={`toolbar-${type}`}
                selected={activeTool.type === type}
              >
                {title}
              </DropdownMenu.Item>
            ))}
            {menuExtras}
          </DropdownMenu.Content>
        </DropdownMenu>
      )}
    </div>
  );
};
