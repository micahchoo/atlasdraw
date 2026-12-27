// Atlasdraw addition: the drawing without the editor, for a reader.
//
// It paints with the editor's own StaticCanvas, so a drawing looks the same in
// both. What the editor draws as elements over that canvas, a frame's name, is
// drawn here too; a new mark of that kind must be added to both.
//
// Import it by this path. The package's index holds the whole editor, and one
// value from it puts that in what a reader downloads.

import React from "react";
import rough from "roughjs/bin/rough";

import { CLASSES, Emitter } from "@atlasdraw/common";
import {
  getFrameLikeTitle,
  getInitializedImageElements,
  isElementInViewport,
  isInitializedImageElement,
  newElementWith,
  Scene,
  ShapeCache,
  updateImageCache,
} from "@atlasdraw/element";

import { getDefaultAppState } from "../appState";
import { addNewFiles } from "../data/addNewFiles";
import { Fonts } from "../fonts/Fonts";
import polyfill from "../polyfill";
import { clearLinkIconCache } from "../renderer/staticScene";
import { Renderer } from "../scene/Renderer";

import StaticCanvas from "./canvases/StaticCanvas";
import { frameNameStyle } from "./frameName";

import "../fonts/fonts.css";
import "./ReadOnlyScene.scss";

import type { StaticCanvasRenderConfig } from "../scene/types";
import type {
  AppClassProperties,
  AppState,
  BinaryFiles,
  ExcalidrawImperativeAPI,
} from "../types";

polyfill();

/** The part of the editor's API that a reader needs. */
export type ReadOnlySceneAPI = Pick<
  ExcalidrawImperativeAPI,
  | "addFiles"
  | "getAppState"
  | "getFiles"
  | "getSceneElements"
  | "onChange"
  | "updateScene"
> & {
  /**
   * CJK text is drawn in a system font until this call. Its own font is many
   * files, so the host calls this when nothing more urgent uses the network.
   */
  loadCJKFont: () => void;
};

interface ReadOnlySceneProps {
  /** Called with the API on mount, and with null on unmount. */
  onAPI: (api: ReadOnlySceneAPI | null) => void;
}

export class ReadOnlyScene extends React.Component<
  ReadOnlySceneProps,
  AppState
> {
  state: AppState = {
    ...getDefaultAppState(),
    viewBackgroundColor: "transparent",
    viewModeEnabled: true,
    // The scene is the world map, as in the editor. Without this a link's icon
    // is a small part of a pixel.
    screenSizedStyles: true,
    width: 0,
    height: 0,
    offsetLeft: 0,
    offsetTop: 0,
  };

  private readonly container = React.createRef<HTMLDivElement>();
  private readonly canvas = document.createElement("canvas");
  private readonly rc = rough.canvas(this.canvas);
  private readonly scene = new Scene();
  private readonly fonts = new Fonts(this.scene);
  private readonly renderer = new Renderer(this.scene);
  private readonly imageCache: AppClassProperties["imageCache"] = new Map();
  private readonly changes = new Emitter<
    Parameters<Parameters<ExcalidrawImperativeAPI["onChange"]>[0]>
  >();
  private files: BinaryFiles = {};
  private mayLoadCJKFont = false;
  private resizeObserver: ResizeObserver | null = null;

  /** One object for all paints: StaticCanvas paints again when it changes. */
  private readonly renderConfig: StaticCanvasRenderConfig = {
    imageCache: this.imageCache,
    isExporting: false,
    renderGrid: false,
    canvasBackgroundColor: this.state.viewBackgroundColor,
    embedsValidationStatus: new Map(),
    elementsPendingErasure: new Set(),
    pendingFlowchartNodes: null,
    theme: this.state.theme,
  };

  private readonly api: ReadOnlySceneAPI = {
    getSceneElements: () => this.scene.getNonDeletedElements(),
    getAppState: () => this.state,
    getFiles: () => this.files,
    onChange: (callback) => this.changes.on(callback),
    updateScene: ({ elements, appState }) => {
      if (appState) {
        this.setState(appState);
      }
      if (elements) {
        this.scene.replaceAllElements(elements);
        void this.fonts.loadSceneFontsExceptCJK().then(this.fonts.onLoaded);
        if (this.mayLoadCJKFont) {
          void this.fonts.loadPaintedCJK();
        }
        void this.loadImages();
      }
    },
    addFiles: (files) => {
      this.files = addNewFiles(this.files, files).files;
      void this.loadImages();
    },
    loadCJKFont: () => {
      this.mayLoadCJKFont = true;
      void this.fonts.loadPaintedCJK();
    },
  };

  componentDidMount() {
    this.scene.onUpdate(() => this.forceUpdate());
    this.resizeObserver = new ResizeObserver(this.updateSize);
    this.resizeObserver.observe(this.container.current!);
    window.addEventListener("resize", this.repaint);
    this.canvas.addEventListener("contextrestored", this.repaint);
    document.fonts.addEventListener("loadingdone", this.onFontsLoaded);
    this.updateSize();
    this.props.onAPI(this.api);
  }

  componentDidUpdate() {
    this.changes.trigger(
      this.scene.getElementsIncludingDeleted(),
      this.state,
      this.files,
    );
  }

  componentWillUnmount() {
    this.props.onAPI(null);
    this.resizeObserver?.disconnect();
    window.removeEventListener("resize", this.repaint);
    this.canvas.removeEventListener("contextrestored", this.repaint);
    document.fonts.removeEventListener("loadingdone", this.onFontsLoaded);
    this.changes.clear();
    this.renderer.destroy();
    // A font or an image that arrives after this finds no element and tells
    // no one.
    this.scene.destroy();
    this.files = {};
    this.imageCache.clear();
    ShapeCache.destroy();
  }

  private updateSize = () => {
    const { clientWidth, clientHeight } = this.container.current!;
    this.setState({ width: clientWidth, height: clientHeight });
  };

  /**
   * Paint each shape again, not from its bitmap. The window's resize also
   * reports a new devicePixelRatio, and a browser that takes back the canvas
   * memory empties the bitmaps too.
   */
  private repaint = () => {
    for (const element of this.scene.getNonDeletedElements()) {
      ShapeCache.delete(element);
    }
    clearLinkIconCache();
    this.scene.triggerUpdate();
  };

  private onFontsLoaded = (event: FontFaceSetLoadEvent) => {
    this.fonts.onLoaded(event.fontfaces);
  };

  /** Load the images whose files are here and that are not loaded yet. */
  private async loadImages() {
    const images = getInitializedImageElements(
      this.scene.getNonDeletedElements(),
    ).filter((element) => !this.imageCache.has(element.fileId));

    const { updatedFiles, erroredFiles } = await updateImageCache({
      imageCache: this.imageCache,
      fileIds: images.map((element) => element.fileId),
      files: this.files,
    });
    if (!updatedFiles.size) {
      return;
    }
    for (const element of images) {
      if (updatedFiles.has(element.fileId)) {
        ShapeCache.delete(element);
      }
    }
    this.scene.mapElements((element) =>
      isInitializedImageElement(element) && erroredFiles.has(element.fileId)
        ? newElementWith(element, { status: "error" })
        : element,
    );
    this.scene.triggerUpdate();
  }

  private renderFrameNames() {
    const { frameRendering, width, height } = this.state;
    if (!frameRendering.enabled || !frameRendering.name) {
      return null;
    }
    const elementsMap = this.scene.getNonDeletedElementsMap();
    return this.scene
      .getNonDeletedFramesLikes()
      .filter((frame) =>
        isElementInViewport(frame, width, height, this.state, elementsMap),
      )
      .map((frame) => (
        <div
          key={frame.id}
          className={CLASSES.FRAME_NAME}
          style={{
            ...frameNameStyle(frame, this.state),
            pointerEvents: "none",
          }}
        >
          {getFrameLikeTitle(frame)}
        </div>
      ));
  }

  render() {
    const sceneNonce = this.scene.getSceneNonce();
    const { elementsMap, visibleElements } =
      this.renderer.getRenderableElements({
        sceneNonce,
        zoom: this.state.zoom,
        offsetLeft: this.state.offsetLeft,
        offsetTop: this.state.offsetTop,
        scrollX: this.state.scrollX,
        scrollY: this.state.scrollY,
        height: this.state.height,
        width: this.state.width,
        editingTextElement: null,
        newElementId: undefined,
      });
    return (
      <div
        ref={this.container}
        className="excalidraw excalidraw-read-only notranslate"
        translate="no"
      >
        <StaticCanvas
          canvas={this.canvas}
          rc={this.rc}
          elementsMap={elementsMap}
          allElementsMap={this.scene.getNonDeletedElementsMap()}
          visibleElements={visibleElements}
          sceneNonce={sceneNonce}
          selectionNonce={undefined}
          scale={window.devicePixelRatio}
          appState={this.state}
          renderConfig={this.renderConfig}
        />
        {this.renderFrameNames()}
      </div>
    );
  }
}
