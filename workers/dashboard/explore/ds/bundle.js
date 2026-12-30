/* @ds-bundle: {"format":4,"namespace":"Alto","components":[{"name":"Button"},{"name":"IconButton"},{"name":"SegmentedControl"},{"name":"Tabs"},{"name":"TabStrip"},{"name":"NavItem"},{"name":"SidebarSection"},{"name":"ThreadItem"},{"name":"AppShell"},{"name":"NavBar"},{"name":"Hero"},{"name":"Footer"},{"name":"Composer"},{"name":"SearchField"},{"name":"ResultList"},{"name":"Kbd"},{"name":"Menu"},{"name":"CommandPalette"},{"name":"Tooltip"},{"name":"Message"},{"name":"CodeBlock"},{"name":"ActivityLog"},{"name":"SuggestionRow"},{"name":"Tile"},{"name":"FileCard"},{"name":"ListRow"},{"name":"PlaceCard"},{"name":"RatingPin"},{"name":"Timeline"},{"name":"ProfileCard"},{"name":"Field"},{"name":"LoginForm"},{"name":"Gradient"},{"name":"ComponentPreview"},{"name":"AppExample"},{"name":"Showcase"},{"name":"AskAI"},{"name":"AppIcon"},{"name":"AppGrid"},{"name":"Avatar"},{"name":"StatusDot"},{"name":"Spinner"},{"name":"NumberPop"},{"name":"TextSwap"},{"name":"IconSwap"},{"name":"GooeyPlus"},{"name":"AvatarGroup"},{"name":"CardStack"},{"name":"TextField"},{"name":"SkeletonReveal"},{"name":"TextReveal"},{"name":"ShimmerText"},{"name":"OrganicShimmer"},{"name":"MorphMenu"},{"name":"Toast"},{"name":"LikeButton"},{"name":"LearnMore"},{"name":"Checkbox"},{"name":"Icon"}]} */
import { shortcutKey } from "alto-ui/keys";
import { host } from "./react-global.ts";

(function (window) {
  'use strict';
  var React = window.React;
  var h = React.createElement;
  var useState = React.useState, useEffect = React.useEffect, useLayoutEffect = React.useLayoutEffect, useRef = React.useRef;

  function cx() {
    return Array.prototype.filter.call(arguments, Boolean).join(' ');
  }
  function omit(obj, keys) {
    var out = {};
    for (var k in obj) if (Object.prototype.hasOwnProperty.call(obj, k) && keys.indexOf(k) < 0) out[k] = obj[k];
    return out;
  }
  function useControlled(value, defaultValue, onChange) {
    var s = useState(defaultValue);
    var controlled = value !== undefined;
    function set(next) {
      if (!controlled) s[1](next);
      if (onChange) onChange(next);
    }
    return [controlled ? value : s[0], set];
  }

  /* Icons: Hugeicons free set, stroke rounded (@hugeicons/core-free-icons 4.4.0, MIT). Names are Hugeicons names in kebab case. */
  var ICON_NODES = {"cookie":[["path",{"d":"M12.0579 22C16.9725 22 21.0638 18.4937 21.9416 13.8586C22.1996 12.4967 21.5931 12.5686 20.3101 12.3438C19.3996 12.1844 18.5498 11.5667 18.2333 10.588C18.0178 9.9216 17.9376 9.89475 17.2352 9.86554C15.7861 9.80529 14.625 8.2689 15.2032 7.02602C15.419 6.56236 15.412 6.50892 15.0078 6.19448C14.3005 5.6443 13.9706 4.6166 14.0978 3.62604C14.2347 2.5591 14.3147 2.1747 13.1854 2.05455C7.45657 1.44501 2 6.0196 2 11.9948C2 17.5205 6.50308 22 12.0579 22Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M12.0078 18L11.9988 18","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"2"}],["path",{"d":"M10 6L9 7","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M17 14L16 15","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M7 15L8 16","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M11.125 12H11M11.25 12C11.25 12.1381 11.1381 12.25 11 12.25C10.8619 12.25 10.75 12.1381 10.75 12C10.75 11.8619 10.8619 11.75 11 11.75C11.1381 11.75 11.25 11.8619 11.25 12Z","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M6.125 10H6M6.25 10C6.25 10.1381 6.13807 10.25 6 10.25C5.86193 10.25 5.75 10.1381 5.75 10C5.75 9.86193 5.86193 9.75 6 9.75C6.13807 9.75 6.25 9.86193 6.25 10Z","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}]],"translate":[["path",{"d":"M5 5.82759H7.7M11 5.82759H9.5M7.7 5.82759H9.5M7.7 5.82759V5M9.5 5.82759C9.18351 6.95937 8.52075 8.02923 7.76429 8.96946M5.83571 11C6.44723 10.4377 7.13788 9.74802 7.76429 8.96946M7.76429 8.96946C7.37857 8.51724 6.83857 7.78558 6.68429 7.45455M7.76429 8.96946L8.92143 10.1724","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M13.5 19L14.3333 17M18.5 19L17.6667 17M14.3333 17L16 13L17.6667 17M14.3333 17H17.6667","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M14 10V8C14 5.17157 14 3.75736 13.1213 2.87868C12.2426 2 10.8284 2 8 2C5.17157 2 3.75736 2 2.87868 2.87868C2 3.75736 2 5.17157 2 8C2 10.8284 2 12.2426 2.87868 13.1213C3.75736 14 5.17157 14 8 14H10","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M10 16C10 13.1716 10 11.7574 10.8787 10.8787C11.7574 10 13.1716 10 16 10C18.8284 10 20.2426 10 21.1213 10.8787C22 11.7574 22 13.1716 22 16C22 18.8284 22 20.2426 21.1213 21.1213C20.2426 22 18.8284 22 16 22C13.1716 22 11.7574 22 10.8787 21.1213C10 20.2426 10 18.8284 10 16Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M4 16.5C4 17.9045 4 18.6067 4.33706 19.1111C4.48298 19.3295 4.67048 19.517 4.88886 19.6629C5.39331 20 6.09554 20 7.5 20","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M20 7.5C20 6.09554 20 5.39331 19.6629 4.88886C19.517 4.67048 19.3295 4.48298 19.1111 4.33706C18.6067 4 17.9045 4 16.5 4","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"github":[["path",{"d":"M10 20.5675C6.57143 21.7248 3.71429 20.5675 2 17","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M10 22V18.7579C10 18.1596 10.1839 17.6396 10.4804 17.1699C10.6838 16.8476 10.5445 16.3904 10.1771 16.2894C7.13394 15.4528 5 14.1077 5 9.64606C5 8.48611 5.38005 7.39556 6.04811 6.4464C6.21437 6.21018 6.29749 6.09208 6.31748 5.9851C6.33746 5.87813 6.30272 5.73852 6.23322 5.45932C5.95038 4.32292 5.96871 3.11619 6.39322 2.02823C6.39322 2.02823 7.27042 1.74242 9.26698 2.98969C9.72282 3.27447 9.95075 3.41686 10.1515 3.44871C10.3522 3.48056 10.6206 3.41384 11.1573 3.28041C11.8913 3.09795 12.6476 3 13.5 3C14.3524 3 15.1087 3.09795 15.8427 3.28041C16.3794 3.41384 16.6478 3.48056 16.8485 3.44871C17.0493 3.41686 17.2772 3.27447 17.733 2.98969C19.7296 1.74242 20.6068 2.02823 20.6068 2.02823C21.0313 3.11619 21.0496 4.32292 20.7668 5.45932C20.6973 5.73852 20.6625 5.87813 20.6825 5.9851C20.7025 6.09207 20.7856 6.21019 20.9519 6.4464C21.6199 7.39556 22 8.48611 22 9.64606C22 14.1077 19.8661 15.4528 16.8229 16.2894C16.4555 16.3904 16.3162 16.8476 16.5196 17.1699C16.8161 17.6396 17 18.1596 17 18.7579V22","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"google":[["circle",{"cx":"12","cy":"12","r":"10","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M12 12H17C17 14.7614 14.7614 17 12 17C9.23858 17 7 14.7614 7 12C7 9.23858 9.23858 7 12 7C13.3807 7 14.6307 7.55964 15.5355 8.46447","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"add-01":[["path",{"d":"M12.001 4.00101V20.001","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M20.001 12.001L4.00098 12.001","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"album-02":[["path",{"d":"M17.5 5.73041V6.00085M17.5 6.00085V6.29128M17.5 6.00085H17.7801M17.5 6.00085H17.25M18 6.00085C18 6.277 17.7761 6.50085 17.5 6.50085C17.2239 6.50085 17 6.277 17 6.00085C17 5.72471 17.2239 5.50085 17.5 5.50085C17.7761 5.50085 18 5.72471 18 6.00085Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M15.5 17.9995C12.6716 17.9995 11.2574 17.9995 10.3787 17.1208C9.5 16.2421 9.5 14.8279 9.5 11.9995V7.99945C9.5 5.17102 9.5 3.75681 10.3787 2.87813C11.2574 1.99945 12.6716 1.99945 15.5 1.99945C18.3284 1.99945 19.7426 1.99945 20.6213 2.87813C21.5 3.75681 21.5 5.17102 21.5 7.99945V11.9995C21.5 14.8279 21.5 16.2421 20.6213 17.1208C19.7426 17.9995 18.3284 17.9995 15.5 17.9995Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M6.62279 5.99878C4.49094 6.58122 3.36407 6.978 2.81621 7.92692C2.19489 9.00308 2.56092 10.3691 3.29297 13.1012L4.32825 16.9649C5.0603 19.6969 5.42632 21.0629 6.50248 21.6843C7.57864 22.3056 8.94466 21.9396 11.6767 21.2075L11.6769 21.2075C12.1594 21.0782 12.5993 20.9603 13 20.8479","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M9.5 13.9995L12.8693 10.6301C13.2731 10.2263 13.8208 9.99945 14.3919 9.99945C15.0873 9.99945 15.7399 10.3353 16.1441 10.9011L20.5 16.9995","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"alert-02":[["path",{"d":"M13.9248 21H10.0752C5.44476 21 3.12955 21 2.27636 19.4939C1.42317 17.9879 2.60736 15.9914 4.97574 11.9985L6.90057 8.75333C9.17559 4.91778 10.3131 3 12 3C13.6869 3 14.8244 4.91777 17.0994 8.75332L19.0243 11.9985C21.3926 15.9914 22.5768 17.9879 21.7236 19.4939C20.8704 21 18.5552 21 13.9248 21Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12 9V13","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12.125 16.75H12M12.25 16.75C12.25 16.8881 12.1381 17 12 17C11.8619 17 11.75 16.8881 11.75 16.75C11.75 16.6119 11.8619 16.5 12 16.5C12.1381 16.5 12.25 16.6119 12.25 16.75Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"arrow-down-01":[["path",{"d":"M18 9.00005C18 9.00005 13.5811 15 12 15C10.4188 15 6 9 6 9","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"arrow-expand-01":[["path",{"d":"M16.4999 3.26621C17.3443 3.25421 20.1408 2.67328 20.7337 3.26621C21.3266 3.85913 20.7457 6.65559 20.7337 7.5M20.5059 3.49097L13.5021 10.4961","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M3.26636 16.5001C3.25436 17.3445 2.67343 20.141 3.26636 20.7339C3.85928 21.3268 6.65574 20.7459 7.50015 20.7339M10.502 13.4976L3.49824 20.5027","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"arrow-left-01":[["path",{"d":"M15 6C15 6 9.00001 10.4189 9 12C8.99999 13.5812 15 18 15 18","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"arrow-left-02":[["path",{"d":"M5.5 12.002H19","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M10.9999 18.002C10.9999 18.002 4.99998 13.583 4.99997 12.0019C4.99996 10.4208 11 6.00195 11 6.00195","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"arrow-right-01":[["path",{"d":"M9.00005 6C9.00005 6 15 10.4189 15 12C15 13.5812 9 18 9 18","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"arrow-right-02":[["path",{"d":"M18.5 12L4.99997 12","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M13 18C13 18 19 13.5811 19 12C19 10.4188 13 6 13 6","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"arrow-up-01":[["path",{"d":"M17.9998 15C17.9998 15 13.5809 9.00001 11.9998 9C10.4187 8.99999 5.99985 15 5.99985 15","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"arrow-up-02":[["path",{"d":"M12 5.5V19","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M18 11C18 11 13.5811 5.00001 12 5C10.4188 4.99999 6 11 6 11","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"arrow-up-right-01":[["path",{"d":"M9 6.65032C9 6.65032 15.9383 6.10759 16.9154 7.08463C17.8924 8.06167 17.3496 15 17.3496 15M16.5 7.5L6.5 17.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"at":[["path",{"d":"M15.6 8.40033V12.9003C15.6 14.3915 16.8088 15.6003 18.3 15.6003C19.7912 15.6003 21 14.3915 21 12.9003V12C21 7.02944 16.9706 3 12 3C7.02944 3 3 7.02944 3 12C3 16.9706 7.02944 21 12 21C14.0265 21 15.8965 20.3302 17.4009 19.2M15.6 12.0003C15.6 13.9886 13.9882 15.6003 12 15.6003C10.0118 15.6003 8.4 13.9886 8.4 12.0003C8.4 10.0121 10.0118 8.40033 12 8.40033C13.9882 8.40033 15.6 10.0121 15.6 12.0003Z","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}]],"attachment-01":[["path",{"d":"M9.5 8V14.5C9.5 15.8807 10.6193 17 12 17C13.3807 17 14.5 15.8807 14.5 14.5V6.5C14.5 4.01472 12.4853 2 10 2C7.51472 2 5.5 4.01472 5.5 6.5V15.5C5.5 19.0899 8.41015 22 12 22C15.5899 22 18.5 19.0899 18.5 15.5V6","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"audio-wave-01":[["path",{"d":"M9 3V21","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M6 7V17","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12 6V18","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M15 9L15 15","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M18 7L18 17","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M21 11L21 13","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M3 11L3 13","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"book-open-01":[["path",{"d":"M7.99978 3.5H6.60021C4.43183 3.5 3.34764 3.5 2.67399 4.17362C2.00034 4.84724 2.00029 5.93144 2.00021 8.09982L2 13.3998C1.99992 15.5684 1.99987 16.6526 2.67353 17.3263C3.34719 18 4.43146 18 6.6 18H8.95042C10.4329 18 11.7092 19.0464 11.9999 20.5V5.5C11.0556 4.24097 9.99989 3.5 7.99978 3.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M16.0001 3.5H17.3997C19.5681 3.5 20.6523 3.5 21.3259 4.17362C21.9996 4.84724 21.9996 5.93144 21.9997 8.09982L21.9999 13.3998C22 15.5684 22 16.6526 21.3264 17.3263C20.6527 18 19.5684 18 17.3999 18H15.0495C13.567 18 12.2907 19.0464 12 20.5V5.5C12.9443 4.24097 14 3.5 16.0001 3.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"bot":[["path",{"d":"M13 7H11C8.19108 7 6.78661 7 5.77772 7.67412C5.34096 7.96596 4.96596 8.34096 4.67412 8.77772C4 9.78661 4 11.1911 4 14C4 16.8089 4 18.2134 4.67412 19.2223C4.96596 19.659 5.34096 20.034 5.77772 20.3259C6.78661 21 8.19108 21 11 21H13C15.8089 21 17.2134 21 18.2223 20.3259C18.659 20.034 19.034 19.659 19.3259 19.2223C20 18.2134 20 16.8089 20 14C20 11.1911 20 9.78661 19.3259 8.77772C19.034 8.34096 18.659 7.96596 18.2223 7.67412C17.2134 7 15.8089 7 13 7Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M4 14H2","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M10 17H14","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M22 14H20","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M15 11V13","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M9 11V13","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12 7C12 5.11438 12 4.17157 11.4142 3.58579C10.8284 3 9.88562 3 8 3","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"browser":[["path",{"d":"M3 12C3 7.75736 3 5.63604 4.31802 4.31802C5.63604 3 7.75736 3 12 3C16.2426 3 18.364 3 19.682 4.31802C21 5.63604 21 7.75736 21 12C21 16.2426 21 18.364 19.682 19.682C18.364 21 16.2426 21 12 21C7.75736 21 5.63604 21 4.31802 19.682C3 18.364 3 16.2426 3 12Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M3 9H21","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"calendar-03":[["path",{"d":"M16 2V6M8 2V6","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M13 4H11C7.22876 4 5.34315 4 4.17157 5.17157C3 6.34315 3 8.22876 3 12V14C3 17.7712 3 19.6569 4.17157 20.8284C5.34315 22 7.22876 22 11 22H13C16.7712 22 18.6569 22 19.8284 20.8284C21 19.6569 21 17.7712 21 14V12C21 8.22876 21 6.34315 19.8284 5.17157C18.6569 4 16.7712 4 13 4Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M3 10H21","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12.1258 14H12.0008M12.1258 18H12.0008M7.625 14H7.5M7.625 18H7.5M16.625 14H16.5M12.2508 14C12.2508 14.1381 12.1389 14.25 12.0008 14.25C11.8628 14.25 11.7508 14.1381 11.7508 14C11.7508 13.8619 11.8628 13.75 12.0008 13.75C12.1389 13.75 12.2508 13.8619 12.2508 14ZM12.2508 18C12.2508 18.1381 12.1389 18.25 12.0008 18.25C11.8628 18.25 11.7508 18.1381 11.7508 18C11.7508 17.8619 11.8628 17.75 12.0008 17.75C12.1389 17.75 12.2508 17.8619 12.2508 18ZM7.75 14C7.75 14.1381 7.63807 14.25 7.5 14.25C7.36193 14.25 7.25 14.1381 7.25 14C7.25 13.8619 7.36193 13.75 7.5 13.75C7.63807 13.75 7.75 13.8619 7.75 14ZM7.75 18C7.75 18.1381 7.63807 18.25 7.5 18.25C7.36193 18.25 7.25 18.1381 7.25 18C7.25 17.8619 7.36193 17.75 7.5 17.75C7.63807 17.75 7.75 17.8619 7.75 18ZM16.75 14C16.75 14.1381 16.6381 14.25 16.5 14.25C16.3619 14.25 16.25 14.1381 16.25 14C16.25 13.8619 16.3619 13.75 16.5 13.75C16.6381 13.75 16.75 13.8619 16.75 14Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"call-02":[["path",{"d":"M8.04253 9.89057L8.32962 9.54607C9.13196 8.58326 9.53312 8.10186 9.67708 7.56536C9.79932 7.10976 9.79165 6.62904 9.65494 6.17757C9.49394 5.64593 9.07762 5.17757 8.24498 4.24085C7.64122 3.56162 7.33933 3.222 6.97835 3.09096C6.67272 2.98002 6.33952 2.97023 6.0279 3.06303C5.65985 3.17264 5.33854 3.49395 4.69593 4.13656L3.87514 4.95736C3.42449 5.408 3.19917 5.63332 3.08405 5.94695C2.96892 6.26057 2.99192 6.54106 3.03791 7.10204C3.64253 14.477 9.52318 20.3577 16.8981 20.9623C17.4591 21.0083 17.7396 21.0313 18.0532 20.9161C18.3669 20.801 18.5922 20.5757 19.0428 20.125L19.8636 19.3043C20.5062 18.6616 20.8275 18.3403 20.9371 17.9723C21.03 17.6607 21.0202 17.3275 20.9092 17.0218C20.7782 16.6608 20.4386 16.359 19.7593 15.7552C18.8226 14.9226 18.3542 14.5062 17.8226 14.3452C17.3711 14.2085 16.8904 14.2009 16.4348 14.3231C15.8983 14.4671 15.4169 14.8682 14.4541 15.6706L14.1096 15.9577C11.2048 14.9894 9.00786 12.7866 8.04253 9.89057Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}]],"camera-01":[["path",{"d":"M12.6974 3.5H11.303C10.5884 3.5 10.2311 3.5 9.91067 3.612C9.71499 3.68039 9.53113 3.77879 9.36568 3.90367C9.09474 4.10816 8.89655 4.40544 8.50018 5L8.50017 5.00001C8.29717 5.30453 7.99794 5.75337 7.87867 5.87871C7.58314 6.18927 7.19563 6.39666 6.77329 6.47029C6.60284 6.5 6.41985 6.5 6.05387 6.5C5.07379 6.5 4.58376 6.5 4.18307 6.61342C3.18074 6.89716 2.39734 7.68055 2.1136 8.68289C2.00018 9.08357 2.00018 9.57361 2.00018 10.5537V14.5C2.00018 17.3284 2.00018 18.7426 2.87886 19.6213C3.75754 20.5 5.17176 20.5 8.00018 20.5H16.0002C18.8286 20.5 20.2428 20.5 21.1215 19.6213C22.0002 18.7426 22.0002 17.3284 22.0002 14.5V10.5537C22.0002 9.57361 22.0002 9.08357 21.8868 8.68289C21.603 7.68055 20.8196 6.89716 19.8173 6.61342C19.4166 6.5 18.9266 6.5 17.9465 6.5C17.5805 6.5 17.3975 6.5 17.2271 6.47029C16.8047 6.39666 16.4172 6.18927 16.1217 5.87871C16.0024 5.75336 15.7032 5.30451 15.5002 5C15.1038 4.40544 14.9056 4.10816 14.6347 3.90367C14.4692 3.77879 14.2854 3.68039 14.0897 3.612C13.7693 3.5 13.412 3.5 12.6974 3.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M16.0002 13C16.0002 15.2091 14.2093 17 12.0002 17C9.79104 17 8.00018 15.2091 8.00018 13C8.00018 10.7909 9.79104 9 12.0002 9C14.2093 9 16.0002 10.7909 16.0002 13Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M19.1252 9.5H19.0002M19.2502 9.5C19.2502 9.63807 19.1383 9.75 19.0002 9.75C18.8621 9.75 18.7502 9.63807 18.7502 9.5C18.7502 9.36193 18.8621 9.25 19.0002 9.25C19.1383 9.25 19.2502 9.36193 19.2502 9.5Z","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}]],"cancel-01":[["path",{"d":"M18.9991 19L5 5.00098","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M19 5L5.00092 18.999","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"cancel-circle":[["path",{"d":"M22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22C17.5228 22 22 17.5228 22 12Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M14.9994 15L12 12.0003M12 12.0003L9 9M12 12.0003L9.00064 15M12 12.0003L15 9","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"checkmark-circle-02":[["path",{"d":"M22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22C17.5228 22 22 17.5228 22 12Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M8 12.5L10.5 15L16 9","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"clock-01":[["circle",{"cx":"12","cy":"12","r":"10","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M12 8V12L14 14","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"clock-04":[["path",{"d":"M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C7.52232 2 3.77426 4.94289 2.5 9H5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12 8V12L14 14","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M2 12C2 12.3373 2.0152 12.6709 2.04494 13M9 22C8.6584 21.8876 8.32471 21.7564 8 21.6078M3.20939 17C3.01655 16.6284 2.84453 16.2433 2.69497 15.8462M4.83122 19.3065C5.1369 19.6358 5.46306 19.9441 5.80755 20.2292","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"command":[["path",{"d":"M15 9V15H9V9H15Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M15 15H18C19.6569 15 21 16.3431 21 18C21 19.6569 19.6569 21 18 21C16.3431 21 15 19.6569 15 18V15Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M9 15.002H6C4.34315 15.002 3 16.3451 3 18.002C3 19.6588 4.34315 21.002 6 21.002C7.65685 21.002 9 19.6588 9 18.002V15.002Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M15 9L15 6C15 4.34315 16.3431 3 18 3C19.6569 3 21 4.34315 21 6C21 7.65685 19.6569 9 18 9H15Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M9 9V6C9 4.34315 7.65685 3 6 3C4.34315 3 3 4.34315 3 6C3 7.65685 4.34315 9 6 9H9Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}]],"computer-terminal-01":[["path",{"d":"M7.5 7.5L8.72654 8.55719C9.24218 9.00163 9.5 9.22386 9.5 9.5C9.5 9.77614 9.24218 9.99836 8.72654 10.4428L7.5 11.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M11.5 12.5H15.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12 21C15.7497 21 17.6246 21 18.9389 20.0451C19.3634 19.7367 19.7367 19.3634 20.0451 18.9389C21 17.6246 21 15.7497 21 12C21 8.25027 21 6.3754 20.0451 5.06107C19.7367 4.6366 19.3634 4.26331 18.9389 3.95491C17.6246 3 15.7497 3 12 3C8.25027 3 6.3754 3 5.06107 3.95491C4.6366 4.26331 4.26331 4.6366 3.95491 5.06107C3 6.3754 3 8.25027 3 12C3 15.7497 3 17.6246 3.95491 18.9389C4.26331 19.3634 4.6366 19.7367 5.06107 20.0451C6.3754 21 8.25027 21 12 21Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"copy-01":[["path",{"d":"M7.5 14.5C7.5 11.2002 7.5 9.55025 8.52513 8.52513C9.55025 7.5 11.2002 7.5 14.5 7.5C17.7998 7.5 19.4497 7.5 20.4749 8.52513C21.5 9.55025 21.5 11.2002 21.5 14.5C21.5 17.7998 21.5 19.4497 20.4749 20.4749C19.4497 21.5 17.7998 21.5 14.5 21.5C11.2002 21.5 9.55025 21.5 8.52513 20.4749C7.5 19.4497 7.5 17.7998 7.5 14.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M7.5 16.5C6.10355 16.5 5.40533 16.5 4.84402 16.3036C3.83866 15.9518 3.0482 15.1613 2.69641 14.156C2.5 13.5947 2.5 12.8964 2.5 11.5V9.5C2.5 6.20017 2.5 4.55025 3.52513 3.52513C4.55025 2.5 6.20017 2.5 9.5 2.5H11.5C12.8964 2.5 13.5947 2.5 14.156 2.69641C15.1613 3.0482 15.9518 3.83866 16.3036 4.84402C16.5 5.40533 16.5 6.10355 16.5 7.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"customer-support":[["path",{"d":"M17 10.8045C17 10.4588 17 10.286 17.052 10.132C17.2032 9.68444 17.6018 9.51076 18.0011 9.32888C18.45 9.12442 18.6744 9.02219 18.8968 9.0042C19.1493 8.98378 19.4022 9.03818 19.618 9.15929C19.9041 9.31984 20.1036 9.62493 20.3079 9.87302C21.2513 11.0188 21.7229 11.5918 21.8955 12.2236C22.0348 12.7334 22.0348 13.2666 21.8955 13.7764C21.6438 14.6979 20.8485 15.4704 20.2598 16.1854C19.9587 16.5511 19.8081 16.734 19.618 16.8407C19.4022 16.9618 19.1493 17.0162 18.8968 16.9958C18.6744 16.9778 18.45 16.8756 18.0011 16.6711C17.6018 16.4892 17.2032 16.3156 17.052 15.868C17 15.714 17 15.5412 17 15.1955V10.8045Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M7 10.8046C7 10.3694 6.98778 9.97821 6.63591 9.6722C6.50793 9.5609 6.33825 9.48361 5.99891 9.32905C5.55001 9.12458 5.32556 9.02235 5.10316 9.00436C4.43591 8.9504 4.07692 9.40581 3.69213 9.87318C2.74875 11.019 2.27706 11.5919 2.10446 12.2237C1.96518 12.7336 1.96518 13.2668 2.10446 13.7766C2.3562 14.6981 3.15152 15.4705 3.74021 16.1856C4.11129 16.6363 4.46577 17.0475 5.10316 16.996C5.32556 16.978 5.55001 16.8757 5.99891 16.6713C6.33825 16.5167 6.50793 16.4394 6.63591 16.3281C6.98778 16.0221 7 15.631 7 15.1957V10.8046Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M5 9C5 5.68629 8.13401 3 12 3C15.866 3 19 5.68629 19 9","stroke":"currentColor","strokeLinecap":"square","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M19 17V17.8C19 19.5673 17.2091 21 15 21H13","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"delete-02":[["path",{"d":"M18.8516 16.3743L19.5 6H4.5L5.14839 16.3743C5.315 19.0401 5.39831 20.373 6.26426 21.1865C7.13021 22 8.46571 22 11.1367 22H12.8633C15.5343 22 16.8698 22 17.7357 21.1865C18.6017 20.373 18.685 19.0401 18.8516 16.3743Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M16 6H21M16 6L15.3778 4.34082C15.0007 3.33524 14.8122 2.83245 14.4402 2.50292C14.3213 2.39765 14.1904 2.3069 14.0501 2.2326C13.6109 2 13.074 2 12 2C10.926 2 10.3891 2 9.9499 2.2326C9.8096 2.3069 9.67865 2.39765 9.55982 2.50292C9.18783 2.83245 8.99928 3.33524 8.62219 4.34082L8 6M16 6H8M3 6H8","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M9.5 11V17M14.5 11V17","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"discover-circle":[["path",{"d":"M22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22C17.5228 22 22 17.5228 22 12Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12.4014 8.29796L15.3213 7.32465C16.2075 7.02924 16.6507 6.88153 16.8846 7.11544C17.1185 7.34935 16.9708 7.79247 16.6753 8.67871L15.702 11.5986C15.1986 13.1088 14.9469 13.8639 14.4054 14.4054C13.8639 14.9469 13.1088 15.1986 11.5986 15.702L8.67871 16.6753C7.79247 16.9708 7.34935 17.1185 7.11544 16.8846C6.88153 16.6507 7.02924 16.2075 7.32465 15.3213L8.29796 12.4014C8.80136 10.8912 9.05306 10.1361 9.59457 9.59457C10.1361 9.05306 10.8912 8.80136 12.4014 8.29796Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12.125 12H12M12.25 12C12.25 12.1381 12.1381 12.25 12 12.25C11.8619 12.25 11.75 12.1381 11.75 12C11.75 11.8619 11.8619 11.75 12 11.75C12.1381 11.75 12.25 11.8619 12.25 12Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"download-01":[["path",{"d":"M2.99969 17.0002C2.99969 17.9302 2.99969 18.3952 3.10192 18.7767C3.37932 19.8119 4.18796 20.6206 5.22324 20.898C5.60474 21.0002 6.06972 21.0002 6.99969 21.0002L16.9997 21.0002C17.9297 21.0002 18.3947 21.0002 18.7762 20.898C19.8114 20.6206 20.6201 19.8119 20.8975 18.7767C20.9997 18.3952 20.9997 17.9302 20.9997 17.0002","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M16.4998 11.5002C16.4998 11.5002 13.1856 16.0002 11.9997 16.0002C10.8139 16.0002 7.49976 11.5002 7.49976 11.5002M11.9997 15.0002V3.00016","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"drag-drop-vertical":[["path",{"d":"M16 6C16 6.55228 15.5523 7 15 7C14.4477 7 14 6.55228 14 6C14 5.44772 14.4477 5 15 5C15.5523 5 16 5.44772 16 6Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M10 6C10 6.55228 9.55228 7 9 7C8.44772 7 8 6.55228 8 6C8 5.44772 8.44772 5 9 5C9.55228 5 10 5.44772 10 6Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M16 18C16 18.5523 15.5523 19 15 19C14.4477 19 14 18.5523 14 18C14 17.4477 14.4477 17 15 17C15.5523 17 16 17.4477 16 18Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M16 12C16 12.5523 15.5523 13 15 13C14.4477 13 14 12.5523 14 12C14 11.4477 14.4477 11 15 11C15.5523 11 16 11.4477 16 12Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M10 18C10 18.5523 9.55228 19 9 19C8.44772 19 8 18.5523 8 18C8 17.4477 8.44772 17 9 17C9.55228 17 10 17.4477 10 18Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M10 12C10 12.5523 9.55228 13 9 13C8.44772 13 8 12.5523 8 12C8 11.4477 8.44772 11 9 11C9.55228 11 10 11.4477 10 12Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"edit-02":[["path",{"d":"M14.0737 3.88545C14.8189 3.07808 15.1915 2.6744 15.5874 2.43893C16.5427 1.87076 17.7191 1.85309 18.6904 2.39232C19.0929 2.6158 19.4769 3.00812 20.245 3.79276C21.0131 4.5774 21.3972 4.96972 21.6159 5.38093C22.1438 6.37312 22.1265 7.57479 21.5703 8.5507C21.3398 8.95516 20.9446 9.33578 20.1543 10.097L10.7506 19.1543C9.25288 20.5969 8.504 21.3182 7.56806 21.6837C6.63212 22.0493 5.6032 22.0224 3.54536 21.9686L3.26538 21.9613C2.63891 21.9449 2.32567 21.9367 2.14359 21.73C1.9615 21.5234 1.98636 21.2043 2.03608 20.5662L2.06308 20.2197C2.20301 18.4235 2.27297 17.5255 2.62371 16.7182C2.97444 15.9109 3.57944 15.2555 4.78943 13.9445L14.0737 3.88545Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M13 4L20 11","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M14 22L22 22","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"favourite":[["path",{"d":"M2 8.69444C2 13.0348 7.58942 17.858 10.4107 19.9677C11.3601 20.6776 12.6399 20.6776 13.5893 19.9677C16.4106 17.858 22 13.0348 22 8.69444C22 5.82563 19.8947 3.5 17 3.5C15.5 3.5 14 4 12 6C10 4 8.5 3.5 7 3.5C4.10526 3.5 2 5.82563 2 8.69444Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"file-01":[["path",{"d":"M8 7L16 7","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M8 11L12 11","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M13 21.5V21C13 18.1716 13 16.7574 13.8787 15.8787C14.7574 15 16.1716 15 19 15H19.5M20 13.3431V10C20 6.22876 20 4.34315 18.8284 3.17157C17.6569 2 15.7712 2 12 2C8.22877 2 6.34315 2 5.17157 3.17157C4 4.34314 4 6.22876 4 10L4 14.5442C4 17.7892 4 19.4117 4.88607 20.5107C5.06508 20.7327 5.26731 20.9349 5.48933 21.1139C6.58831 22 8.21082 22 11.4558 22C12.1614 22 12.5141 22 12.8372 21.886C12.9044 21.8623 12.9702 21.835 13.0345 21.8043C13.3436 21.6564 13.593 21.407 14.0919 20.9081L18.8284 16.1716C19.4065 15.5935 19.6955 15.3045 19.8478 14.9369C20 14.5694 20 14.1606 20 13.3431Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"file-zip":[["path",{"d":"M4 22V9.45584C4 6.21082 4 4.58831 4.88607 3.48933C5.06508 3.26731 5.26731 3.06508 5.48933 2.88607C6.58831 2 8.21082 2 11.4558 2C12.1614 2 12.5141 2 12.8372 2.11401C12.9044 2.13772 12.9702 2.165 13.0345 2.19575C13.3436 2.34355 13.593 2.593 14.0919 3.09188L18.8284 7.82843C19.4065 8.40649 19.6955 8.69552 19.8478 9.06306C20 9.4306 20 9.83935 20 10.6569V14C20 17.7712 20 19.6569 18.8284 20.8284C17.8971 21.7598 16.5144 21.9508 14.0919 21.9899M13 2.5V3C13 5.82843 13 7.24264 13.8787 8.12132C14.7574 9 16.1716 9 19 9H19.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M7.5 5.5H7M10 7.5H9.5M7.5 9.5H7M10 11.5226H9.5M7.5 13.5H7","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M11 22.0001V19C11 17.8954 10.1046 17 9 17C7.89543 17 7 17.8954 7 19V22.0001H11Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"files-01":[["path",{"d":"M14.4998 19H12.4998C9.67139 19 8.25718 19 7.3785 18.1213C6.49982 17.2426 6.49982 15.8284 6.49982 13V8C6.49982 5.17157 6.49982 3.75736 7.3785 2.87868C8.25718 2 9.67139 2 12.4998 2H13.843C14.6605 2 15.0692 2 15.4368 2.15224C15.8043 2.30448 16.0933 2.59351 16.6714 3.17157L19.3282 5.82843C19.9063 6.40648 20.1953 6.69552 20.3476 7.06306C20.4998 7.4306 20.4998 7.83935 20.4998 8.65685V13C20.4998 15.8284 20.4998 17.2426 19.6211 18.1213C18.7425 19 17.3282 19 14.4998 19Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M14.9998 2.5V3.5C14.9998 5.38562 14.9998 6.32843 15.5856 6.91421C16.1714 7.5 17.1142 7.5 18.9998 7.5H19.9998","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M6.49945 5C4.8426 5 3.49945 6.34315 3.49945 8V16C3.49945 18.8285 3.49945 20.2427 4.37813 21.1213C5.25681 22 6.67102 22 9.49945 22H14.4998C16.1566 22 17.4998 20.6568 17.4998 19","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M10 11H14M10 15H17","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"filter-horizontal":[["path",{"d":"M3 7H6","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M3 17H9","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M18 17L21 17","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M15 7L21 7","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M6 7C6 6.06812 6 5.60218 6.15224 5.23463C6.35523 4.74458 6.74458 4.35523 7.23463 4.15224C7.60218 4 8.06812 4 9 4C9.93188 4 10.3978 4 10.7654 4.15224C11.2554 4.35523 11.6448 4.74458 11.8478 5.23463C12 5.60218 12 6.06812 12 7C12 7.93188 12 8.39782 11.8478 8.76537C11.6448 9.25542 11.2554 9.64477 10.7654 9.84776C10.3978 10 9.93188 10 9 10C8.06812 10 7.60218 10 7.23463 9.84776C6.74458 9.64477 6.35523 9.25542 6.15224 8.76537C6 8.39782 6 7.93188 6 7Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M12 17C12 16.0681 12 15.6022 12.1522 15.2346C12.3552 14.7446 12.7446 14.3552 13.2346 14.1522C13.6022 14 14.0681 14 15 14C15.9319 14 16.3978 14 16.7654 14.1522C17.2554 14.3552 17.6448 14.7446 17.8478 15.2346C18 15.6022 18 16.0681 18 17C18 17.9319 18 18.3978 17.8478 18.7654C17.6448 19.2554 17.2554 19.6448 16.7654 19.8478C16.3978 20 15.9319 20 15 20C14.0681 20 13.6022 20 13.2346 19.8478C12.7446 19.6448 12.3552 19.2554 12.1522 18.7654C12 18.3978 12 17.9319 12 17Z","stroke":"currentColor","strokeWidth":"1.5"}]],"folder-01":[["path",{"d":"M13.6656 6.49446H16C18.8284 6.49446 20.2426 6.49446 21.1213 7.37314C22 8.25182 22 9.66603 22 12.4945V14.5C22 17.3284 22 18.7426 21.1213 19.6213C20.2426 20.5 18.8284 20.5 16 20.5H8C5.17157 20.5 3.75736 20.5 2.87868 19.6213C2 18.7426 2 17.3284 2 14.5V8.99183C2 6.65409 2 5.48521 2.61604 4.67881C2.7778 4.46706 2.96706 4.2778 3.17881 4.11604C3.98521 3.5 5.15409 3.5 7.49183 3.5C8.16633 3.5 8.50358 3.5 8.81392 3.60442C8.8976 3.63257 8.97932 3.66623 9.05854 3.70518C9.35239 3.84965 9.59179 4.08719 10.0706 4.56227L10.8483 5.33389C11.4254 5.9066 11.714 6.19295 12.08 6.3437C12.446 6.49446 12.8525 6.49446 13.6656 6.49446Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"folder-open":[["path",{"d":"M3.93802 21H14.9395C17.1335 21 18.2305 21 19.0351 20.3884C19.8398 19.7768 20.1334 18.7198 20.7206 16.6059L21.9197 12.289C21.973 12.0972 22 11.8991 22 11.7001C22 10.485 21.015 9.5 19.7999 9.5H12.5634C10.5123 9.5 9.48671 9.5 8.71918 10.0273C8.59312 10.1139 8.47387 10.21 8.36246 10.3148C7.68418 10.9528 7.46632 11.9549 7.03061 13.9592L5.83181 19.4737C5.63814 20.3646 4.84972 21 3.93802 21ZM3.93802 21C2.86768 21 2 20.1323 2 19.062V7.76613C2 5.53633 2 4.42144 2.68424 3.72186C2.69664 3.70918 2.70918 3.69664 2.72186 3.68424C3.42144 3 4.53633 3 6.76613 3C7.37053 3 7.67273 3 7.94502 3.11102C7.95015 3.11311 7.95527 3.11523 7.96038 3.11738C8.23142 3.23142 8.4451 3.4451 8.87248 3.87248L9.62132 4.62132C10.0549 5.05487 10.2716 5.27164 10.5473 5.38582C10.823 5.5 11.1295 5.5 11.7426 5.5H16.5C17.5245 5.5 18.0367 5.5 18.4454 5.65383C19.0922 5.89728 19.6027 6.40776 19.8462 7.0546C20 7.46331 20 7.97554 20 9","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"globe-02":[["circle",{"cx":"12","cy":"12","r":"10","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M8 12C8 18 12 22 12 22C12 22 16 18 16 12C16 6 12 2 12 2C12 2 8 6 8 12Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M21 15H3","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M21 9H3","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"grid-table":[["path",{"d":"M13 3H11C7.22876 3 5.34315 3 4.17157 4.17157C3 5.34315 3 7.22876 3 11V13C3 16.7712 3 18.6569 4.17157 19.8284C5.34315 21 7.22876 21 11 21H13C16.7712 21 18.6569 21 19.8284 19.8284C21 18.6569 21 16.7712 21 13V11C21 7.22876 21 5.34315 19.8284 4.17157C18.6569 3 16.7712 3 13 3Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M9 3V21","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M15 3V21","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M21.0001 9L3.00014 9","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M21.0001 15L3.00014 15","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"grid-view":[["path",{"d":"M3.88884 9.66294C4.39329 10 5.09552 10 6.49998 10C7.90445 10 8.60668 10 9.11113 9.66294C9.32951 9.51702 9.51701 9.32952 9.66292 9.11114C9.99998 8.60669 9.99998 7.90446 9.99998 6.5C9.99998 5.09554 9.99998 4.39331 9.66292 3.88886C9.51701 3.67048 9.32951 3.48298 9.11113 3.33706C8.60668 3 7.90445 3 6.49998 3C5.09552 3 4.39329 3 3.88884 3.33706C3.67046 3.48298 3.48296 3.67048 3.33705 3.88886C2.99998 4.39331 2.99998 5.09554 2.99998 6.5C2.99998 7.90446 2.99998 8.60669 3.33705 9.11114C3.48296 9.32952 3.67046 9.51702 3.88884 9.66294Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M14.8888 9.66294C15.3933 10 16.0955 10 17.5 10C18.9044 10 19.6067 10 20.1111 9.66294C20.3295 9.51702 20.517 9.32952 20.6629 9.11114C21 8.60669 21 7.90446 21 6.5C21 5.09554 21 4.39331 20.6629 3.88886C20.517 3.67048 20.3295 3.48298 20.1111 3.33706C19.6067 3 18.9044 3 17.5 3C16.0955 3 15.3933 3 14.8888 3.33706C14.6705 3.48298 14.483 3.67048 14.337 3.88886C14 4.39331 14 5.09554 14 6.5C14 7.90446 14 8.60669 14.337 9.11114C14.483 9.32952 14.6705 9.51702 14.8888 9.66294Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M3.88884 20.6629C4.39329 21 5.09552 21 6.49998 21C7.90445 21 8.60668 21 9.11113 20.6629C9.32951 20.517 9.51701 20.3295 9.66292 20.1111C9.99998 19.6067 9.99998 18.9045 9.99998 17.5C9.99998 16.0955 9.99998 15.3933 9.66292 14.8889C9.51701 14.6705 9.32951 14.483 9.11113 14.3371C8.60668 14 7.90445 14 6.49998 14C5.09552 14 4.39329 14 3.88884 14.3371C3.67046 14.483 3.48296 14.6705 3.33705 14.8889C2.99998 15.3933 2.99998 16.0955 2.99998 17.5C2.99998 18.9045 2.99998 19.6067 3.33705 20.1111C3.48296 20.3295 3.67046 20.517 3.88884 20.6629Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M14.8888 20.6629C15.3933 21 16.0955 21 17.5 21C18.9044 21 19.6067 21 20.1111 20.6629C20.3295 20.517 20.517 20.3295 20.6629 20.1111C21 19.6067 21 18.9045 21 17.5C21 16.0955 21 15.3933 20.6629 14.8889C20.517 14.6705 20.3295 14.483 20.1111 14.3371C19.6067 14 18.9044 14 17.5 14C16.0955 14 15.3933 14 14.8888 14.3371C14.6705 14.483 14.483 14.6705 14.337 14.8889C14 15.3933 14 16.0955 14 17.5C14 18.9045 14 19.6067 14.337 20.1111C14.483 20.3295 14.6705 20.517 14.8888 20.6629Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}]],"image-01":[["circle",{"cx":"7.5","cy":"7.5","r":"1.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M2.5 12C2.5 7.52166 2.5 5.28249 3.89124 3.89124C5.28249 2.5 7.52166 2.5 12 2.5C16.4783 2.5 18.7175 2.5 20.1088 3.89124C21.5 5.28249 21.5 7.52166 21.5 12C21.5 16.4783 21.5 18.7175 20.1088 20.1088C18.7175 21.5 16.4783 21.5 12 21.5C7.52166 21.5 5.28249 21.5 3.89124 20.1088C2.5 18.7175 2.5 16.4783 2.5 12Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M5 21C9.37246 15.775 14.2741 8.88406 21.4975 13.5424","stroke":"currentColor","strokeWidth":"1.5"}]],"information-circle":[["circle",{"cx":"12","cy":"12","r":"10","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12 16V12","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12.125 8.25H12M12.25 8.25C12.25 8.11193 12.1381 8 12 8C11.8619 8 11.75 8.11193 11.75 8.25C11.75 8.38807 11.8619 8.5 12 8.5C12.1381 8.5 12.25 8.38807 12.25 8.25Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"keyboard":[["path",{"d":"M14.5 7H9.5C6.21252 7 4.56878 7 3.46243 7.90796C3.25989 8.07418 3.07418 8.25989 2.90796 8.46243C2 9.56878 2 11.2125 2 14.5C2 17.7875 2 19.4312 2.90796 20.5376C3.07418 20.7401 3.25989 20.9258 3.46243 21.092C4.56878 22 6.21252 22 9.5 22H14.5C17.7875 22 19.4312 22 20.5376 21.092C20.7401 20.9258 20.9258 20.7401 21.092 20.5376C22 19.4312 22 17.7875 22 14.5C22 11.2125 22 9.56878 21.092 8.46243C20.9258 8.25989 20.7401 8.07418 20.5376 7.90796C19.4312 7 17.7875 7 14.5 7Z","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M12 7V5C12 4.44772 12.4477 4 13 4C13.5523 4 14 3.55228 14 3V2","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M7 12L8 12","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M11.5 12L12.5 12","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M16 12L17 12","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M7 17L17 17","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"laptop":[["path",{"d":"M20.4999 16.5V8.5C20.4999 6.14298 20.4999 4.96447 19.7676 4.23223C19.0354 3.5 17.8569 3.5 15.4999 3.5H8.49988C6.14286 3.5 4.96434 3.5 4.23211 4.23223C3.49988 4.96447 3.49988 6.14298 3.49988 8.5V16.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M21.9841 20.5H2.01567C1.63273 20.5 1.38367 20.1088 1.55493 19.7764L3.49988 16.5H20.4999L22.4448 19.7764C22.6161 20.1088 22.367 20.5 21.9841 20.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"layers-01":[["path",{"d":"M8.64298 3.14559L6.93816 3.93362C4.31272 5.14719 3 5.75397 3 6.75C3 7.74603 4.31272 8.35281 6.93817 9.56638L8.64298 10.3544C10.2952 11.1181 11.1214 11.5 12 11.5C12.8786 11.5 13.7048 11.1181 15.357 10.3544L17.0618 9.56638C19.6873 8.35281 21 7.74603 21 6.75C21 5.75397 19.6873 5.14719 17.0618 3.93362L15.357 3.14559C13.7048 2.38186 12.8786 2 12 2C11.1214 2 10.2952 2.38186 8.64298 3.14559Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M20.788 11.0972C20.9293 11.2959 21 11.5031 21 11.7309C21 12.7127 19.6873 13.3109 17.0618 14.5072L15.357 15.284C13.7048 16.0368 12.8786 16.4133 12 16.4133C11.1214 16.4133 10.2952 16.0368 8.64298 15.284L6.93817 14.5072C4.31272 13.3109 3 12.7127 3 11.7309C3 11.5031 3.07067 11.2959 3.212 11.0972","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M20.3767 16.2661C20.7922 16.5971 21 16.927 21 17.3176C21 18.2995 19.6873 18.8976 17.0618 20.0939L15.357 20.8707C13.7048 21.6236 12.8786 22 12 22C11.1214 22 10.2952 21.6236 8.64298 20.8707L6.93817 20.0939C4.31272 18.8976 3 18.2995 3 17.3176C3 16.927 3.20778 16.5971 3.62334 16.2661","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"layout-01":[["path",{"d":"M3.89124 20.1088C2.5 18.7175 2.5 16.4783 2.5 12C2.5 7.52166 2.5 5.28249 3.89124 3.89124C5.28248 2.5 7.52166 2.5 12 2.5C16.4783 2.5 18.7175 2.5 20.1088 3.89124C21.5 5.28248 21.5 7.52166 21.5 12C21.5 16.4783 21.5 18.7175 20.1088 20.1088C18.7175 21.5 16.4783 21.5 12 21.5C7.52166 21.5 5.28249 21.5 3.89124 20.1088Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M2.5 9L21.5 9","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M8 21.5L8 9","stroke":"currentColor","strokeWidth":"1.5"}]],"left-to-right-list-bullet":[["path",{"d":"M8 5.5L20 5.5","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M8 12.5L20 12.5","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M8 19.5L20 19.5","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M4.375 5.5H4.25M4.5 5.5C4.5 5.63807 4.38807 5.75 4.25 5.75C4.11193 5.75 4 5.63807 4 5.5C4 5.36193 4.11193 5.25 4.25 5.25C4.38807 5.25 4.5 5.36193 4.5 5.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M4.375 12.5H4.25M4.5 12.5C4.5 12.6381 4.38807 12.75 4.25 12.75C4.11193 12.75 4 12.6381 4 12.5C4 12.3619 4.11193 12.25 4.25 12.25C4.38807 12.25 4.5 12.3619 4.5 12.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M4.375 19.5H4.25M4.5 19.5C4.5 19.6381 4.38807 19.75 4.25 19.75C4.11193 19.75 4 19.6381 4 19.5C4 19.3619 4.11193 19.25 4.25 19.25C4.38807 19.25 4.5 19.3619 4.5 19.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"link-01":[["path",{"d":"M9.14339 10.691L9.35031 10.4841C11.329 8.50532 14.5372 8.50532 16.5159 10.4841C18.4947 12.4628 18.4947 15.671 16.5159 17.6497L13.6497 20.5159C11.671 22.4947 8.46279 22.4947 6.48405 20.5159C4.50532 18.5372 4.50532 15.329 6.48405 13.3503L6.9484 12.886","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M17.0516 11.114L17.5159 10.6497C19.4947 8.67095 19.4947 5.46279 17.5159 3.48405C15.5372 1.50532 12.329 1.50532 10.3503 3.48405L7.48405 6.35031C5.50532 8.32904 5.50532 11.5372 7.48405 13.5159C9.46279 15.4947 12.671 15.4947 14.6497 13.5159L14.8566 13.309","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}]],"link-square-02":[["path",{"d":"M11.0991 3.00012C7.45013 3.00669 5.53932 3.09629 4.31817 4.31764C3.00034 5.63568 3.00034 7.75704 3.00034 11.9997C3.00034 16.2424 3.00034 18.3638 4.31817 19.6818C5.63599 20.9999 7.75701 20.9999 11.9991 20.9999C16.241 20.9999 18.3621 20.9999 19.6799 19.6818C20.901 18.4605 20.9906 16.5493 20.9972 12.8998","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M20.556 3.49612L11.0487 13.0586M20.556 3.49612C20.062 3.00151 16.7343 3.04761 16.0308 3.05762M20.556 3.49612C21.05 3.99074 21.0039 7.32273 20.9939 8.02714","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"loading-03":[["path",{"d":"M12 3V6","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M12 18V21","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M21 12L18 12","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M6 12L3 12","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M18.3635 5.63672L16.2422 7.75804","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M7.75804 16.2422L5.63672 18.3635","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M18.3635 18.3635L16.2422 16.2422","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M7.75804 7.75804L5.63672 5.63672","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}]],"location-01":[["path",{"d":"M13.6177 21.367C13.1841 21.773 12.6044 22 12.0011 22C11.3978 22 10.8182 21.773 10.3845 21.367C6.41302 17.626 1.09076 13.4469 3.68627 7.37966C5.08963 4.09916 8.45834 2 12.0011 2C15.5439 2 18.9126 4.09916 20.316 7.37966C22.9082 13.4393 17.599 17.6389 13.6177 21.367Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M15.5 11C15.5 12.933 13.933 14.5 12 14.5C10.067 14.5 8.5 12.933 8.5 11C8.5 9.067 10.067 7.5 12 7.5C13.933 7.5 15.5 9.067 15.5 11Z","stroke":"currentColor","strokeWidth":"1.5"}]],"logout-01":[["path",{"d":"M15.5 8.04045C15.4588 6.87972 15.3216 6.15451 14.8645 5.58671C14.2114 4.77536 13.0944 4.52064 10.8605 4.01121L9.85915 3.78286C6.4649 3.00882 4.76777 2.6218 3.63388 3.51317C2.5 4.40454 2.5 6.1257 2.5 9.56803V14.432C2.5 17.8743 2.5 19.5955 3.63388 20.4868C4.76777 21.3782 6.4649 20.9912 9.85915 20.2171L10.8605 19.9888C13.0944 19.4794 14.2114 19.2246 14.8645 18.4133C15.3216 17.8455 15.4588 17.1203 15.5 15.9595","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M18.5 9.01172C18.5 9.01172 21.5 11.2212 21.5 12.0117C21.5 12.8023 18.5 15.0117 18.5 15.0117M21 12.0117H8.49998","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"mail-01":[["path",{"d":"M2 6L8.91302 9.91697C11.4616 11.361 12.5384 11.361 15.087 9.91697L22 6","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M2.01577 13.4756C2.08114 16.5412 2.11383 18.0739 3.24496 19.2094C4.37608 20.3448 5.95033 20.3843 9.09883 20.4634C11.0393 20.5122 12.9607 20.5122 14.9012 20.4634C18.0497 20.3843 19.6239 20.3448 20.7551 19.2094C21.8862 18.0739 21.9189 16.5412 21.9842 13.4756C22.0053 12.4899 22.0053 11.5101 21.9842 10.5244C21.9189 7.45886 21.8862 5.92609 20.7551 4.79066C19.6239 3.65523 18.0497 3.61568 14.9012 3.53657C12.9607 3.48781 11.0393 3.48781 9.09882 3.53656C5.95033 3.61566 4.37608 3.65521 3.24495 4.79065C2.11382 5.92608 2.08114 7.45885 2.01576 10.5244C1.99474 11.5101 1.99475 12.4899 2.01577 13.4756Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}]],"menu-01":[["path",{"d":"M4 5L20 5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M4 12L20 12","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M4 19L20 19","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"message-01":[["path",{"d":"M21.9598 12.9919C21.6856 17.2342 18.3536 20.6134 14.1706 20.8915C13.4574 20.9389 12.7285 21.001 12 21.001C10.4054 21.001 8.95127 20.8637 7.44544 20.2902C7.44544 20.2902 5.56108 21.7589 3.69962 21.4587C3.31009 21.3959 3.11532 21.3644 3.00091 21.1343C2.8865 20.9042 3.00788 20.6756 3.25063 20.2185C3.65964 19.4483 3.92248 18.6737 3.80076 17.8306C3.73703 17.3892 3.50433 16.9974 3.27644 16.6136L3.26529 16.5948C2.62637 15.5188 2.12462 14.2975 2.04024 12.9919C1.98659 12.1617 1.98659 11.3019 2.04024 10.4717C2.31441 6.22935 5.64639 2.85011 9.8294 2.57205C11.2536 2.47738 12.7435 2.47719 14.1706 2.57205C18.3536 2.85011 21.6856 6.22935 21.9598 10.4717C22.0134 11.3019 22.0134 12.1617 21.9598 12.9919Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M8.75 14.501H15.25M8.75 9.50098H12.25","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"mic-01":[["path",{"d":"M7 6.5C7 4.01472 9.01472 2 11.5 2C13.9853 2 16 4.01472 16 6.5V11.5C16 13.9853 13.9853 16 11.5 16C9.01472 16 7 13.9853 7 11.5V6.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M11.5 19H11.0828C7.57267 19 4.57706 16.4623 4 13M11.5 19H11.9172C15.4273 19 18.4229 16.4623 19 13M11.5 19V22","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"minus-sign":[["path",{"d":"M20 12L4 12","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"more-horizontal":[["path",{"d":"M6.00449 12.5V12M18.0045 12.5V12M12.0045 12.5V12M7.00449 12.5C7.00449 11.9477 6.55677 11.5 6.00449 11.5C5.4522 11.5 5.00449 11.9477 5.00449 12.5C5.00449 13.0523 5.4522 13.5 6.00449 13.5C6.55677 13.5 7.00449 13.0523 7.00449 12.5ZM19.0045 12.5C19.0045 11.9477 18.5568 11.5 18.0045 11.5C17.4522 11.5 17.0045 11.9477 17.0045 12.5C17.0045 13.0523 17.4522 13.5 18.0045 13.5C18.5568 13.5 19.0045 13.0523 19.0045 12.5ZM13.0045 12.5C13.0045 11.9477 12.5568 11.5 12.0045 11.5C11.4522 11.5 11.0045 11.9477 11.0045 12.5C11.0045 13.0523 11.4522 13.5 12.0045 13.5C12.5568 13.5 13.0045 13.0523 13.0045 12.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"notification-01":[["path",{"d":"M15.5 18C15.5 19.933 13.933 21.5 12 21.5C10.067 21.5 8.5 19.933 8.5 18","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M19.2311 18H4.76887C3.79195 18 3 17.208 3 16.2311C3 15.762 3.18636 15.3121 3.51809 14.9803L4.12132 14.3771C4.68393 13.8145 5 13.0514 5 12.2558V9.5C5 5.63401 8.13401 2.5 12 2.5C15.866 2.5 19 5.634 19 9.5V12.2558C19 13.0514 19.3161 13.8145 19.8787 14.3771L20.4819 14.9803C20.8136 15.3121 21 15.762 21 16.2311C21 17.208 20.208 18 19.2311 18Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"pencil-edit-02":[["path",{"d":"M16.4249 4.60509L17.4149 3.6151C18.2351 2.79497 19.5648 2.79497 20.3849 3.6151C21.205 4.43524 21.205 5.76493 20.3849 6.58507L19.3949 7.57506M16.4249 4.60509L9.76558 11.2644C9.25807 11.772 8.89804 12.4078 8.72397 13.1041L8 16L10.8959 15.276C11.5922 15.102 12.228 14.7419 12.7356 14.2344L19.3949 7.57506M16.4249 4.60509L19.3949 7.57506","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M18.9999 13.5C18.9999 16.7875 18.9999 18.4312 18.092 19.5376C17.9258 19.7401 17.7401 19.9258 17.5375 20.092C16.4312 21 14.7874 21 11.4999 21H11C7.22876 21 5.34316 21 4.17159 19.8284C3.00003 18.6569 3 16.7712 3 13V12.5C3 9.21252 3 7.56879 3.90794 6.46244C4.07417 6.2599 4.2599 6.07417 4.46244 5.90794C5.56879 5 7.21252 5 10.5 5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"pin":[["path",{"d":"M3 21L8 16","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M13.2585 18.8714C9.51516 18.0215 5.97844 14.4848 5.12853 10.7415C4.99399 10.1489 4.92672 9.85266 5.12161 9.37197C5.3165 8.89129 5.55457 8.74255 6.03071 8.44509C7.10705 7.77265 8.27254 7.55888 9.48209 7.66586C11.1793 7.81598 12.0279 7.89104 12.4512 7.67048C12.8746 7.44991 13.1622 6.93417 13.7376 5.90269L14.4664 4.59604C14.9465 3.73528 15.1866 3.3049 15.7513 3.10202C16.316 2.89913 16.6558 3.02199 17.3355 3.26771C18.9249 3.84236 20.1576 5.07505 20.7323 6.66449C20.978 7.34417 21.1009 7.68401 20.898 8.2487C20.6951 8.8134 20.2647 9.05346 19.4039 9.53358L18.0672 10.2792C17.0376 10.8534 16.5229 11.1406 16.3024 11.568C16.0819 11.9955 16.162 12.8256 16.3221 14.4859C16.4399 15.7068 16.2369 16.88 15.5555 17.9697C15.2577 18.4458 15.1088 18.6839 14.6283 18.8786C14.1477 19.0733 13.8513 19.006 13.2585 18.8714Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"plug-01":[["path",{"d":"M15.5 2V6M8.5 6V2","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M6.00446 7.61331C5.93719 6.74273 6.63957 6 7.53014 6H16.4699C17.3604 6 18.0628 6.74273 17.9955 7.61331L17.8117 9.99197C17.6796 11.7019 17.1011 13.3498 16.132 14.7773L15.5312 15.6622C14.9638 16.4979 14.0077 17 12.9838 17H11.0162C9.99228 17 9.03617 16.4979 8.46881 15.6622L7.86803 14.7773C6.89885 13.3498 6.32041 11.7019 6.18827 9.99197L6.00446 7.61331Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M12 17V22","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M11 9H13","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"presentation-01":[["path",{"d":"M2.5 11C2.5 13.8284 2.5 15.2426 3.37868 16.1213C4.25736 17 5.67157 17 8.5 17H15.5C18.3284 17 19.7426 17 20.6213 16.1213C21.5 15.2426 21.5 13.8284 21.5 11V8C21.5 5.17157 21.5 3.75736 20.6213 2.87868C19.7426 2 18.3284 2 15.5 2H8.5C5.67157 2 4.25736 2 3.37868 2.87868C2.5 3.75736 2.5 5.17157 2.5 8V11Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M7 22L12.0001 19L17 22","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12 17V22","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}]],"puzzle":[["path",{"d":"M12.828 6.00096C12.9388 5.68791 12.999 5.35099 12.999 5C12.999 3.34315 11.6559 2 9.99904 2C8.34219 2 6.99904 3.34315 6.99904 5C6.99904 5.35099 7.05932 5.68791 7.17008 6.00096C4.88532 6.0093 3.66601 6.09039 2.87772 6.87868C2.08951 7.66689 2.00836 8.88603 2 11.1704C2.31251 11.06 2.64876 11 2.99904 11C4.6559 11 5.99904 12.3431 5.99904 14C5.99904 15.6569 4.6559 17 2.99904 17C2.64876 17 2.31251 16.94 2 16.8296C2.00836 19.114 2.08951 20.3331 2.87772 21.1213C3.66593 21.9095 4.88508 21.9907 7.16941 21.999C7.05908 21.6865 6.99904 21.3503 6.99904 21C6.99904 19.3431 8.34219 18 9.99904 18C11.6559 18 12.999 19.3431 12.999 21C12.999 21.3503 12.939 21.6865 12.8287 21.999C15.113 21.9907 16.3322 21.9095 17.1204 21.1213C17.9086 20.333 17.9897 19.1137 17.9981 16.829C18.3111 16.9397 18.648 17 18.999 17C20.6559 17 21.999 15.6569 21.999 14C21.999 12.3431 20.6559 11 18.999 11C18.648 11 18.3111 11.0603 17.9981 11.171C17.9897 8.88627 17.9086 7.66697 17.1204 6.87868C16.3321 6.09039 15.1128 6.0093 12.828 6.00096Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}]],"record":[["circle",{"cx":"12","cy":"12","r":"8","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}]],"refresh":[["path",{"d":"M20.0092 2V5.13219C20.0092 5.42605 19.6418 5.55908 19.4537 5.33333C17.6226 3.2875 14.9617 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22C17.5228 22 22 17.5228 22 12","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"search-01":[["path",{"d":"M17 17L21 21","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M19 11C19 6.58172 15.4183 3 11 3C6.58172 3 3 6.58172 3 11C3 15.4183 6.58172 19 11 19C15.4183 19 19 15.4183 19 11Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"sent":[["path",{"d":"M21.0477 3.05293C18.8697 0.707363 2.48648 6.4532 2.50001 8.551C2.51535 10.9299 8.89809 11.6617 10.6672 12.1581C11.7311 12.4565 12.016 12.7625 12.2613 13.8781C13.3723 18.9305 13.9301 21.4435 15.2014 21.4996C17.2278 21.5892 23.1733 5.342 21.0477 3.05293Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M11.4999 12.5L14.9999 9","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"settings-01":[["path",{"d":"M3.95631 10.5829L3.03254 9.07084C2.74505 8.60024 2.7389 8.00978 3.01652 7.5333L3.63533 6.47124C3.90953 6.00064 4.41721 5.71571 4.96162 5.7269L6.69131 5.76245C6.92616 5.76728 7.15379 5.68727 7.34333 5.54846C7.79531 5.21745 8.28334 4.93276 8.80042 4.70139C9.01191 4.60675 9.19222 4.45165 9.30469 4.24903L10.1203 2.77965C10.3847 2.30328 10.8865 2.00781 11.4312 2.00781H12.6937C13.2384 2.00781 13.7403 2.30329 14.0047 2.77966L14.8202 4.24902C14.9327 4.45165 15.113 4.60675 15.3245 4.70139C15.8416 4.93274 16.3296 5.2174 16.7815 5.54838C16.9711 5.68718 17.1987 5.76718 17.4336 5.76235L19.1634 5.72676C19.7078 5.71557 20.2155 6.00049 20.4897 6.47111L21.1085 7.53314C21.3862 8.00963 21.38 8.60009 21.0925 9.07068L20.1687 10.5828C20.0481 10.7803 20.002 11.0134 20.0235 11.2439C20.0707 11.7486 20.0707 12.267 20.0235 12.7717C20.002 13.0022 20.0481 13.2353 20.1687 13.4329L21.0924 14.9448C21.3799 15.4154 21.3861 16.0058 21.1084 16.4823L20.4896 17.5444C20.2154 18.015 19.7077 18.2999 19.1633 18.2887L17.4338 18.2531C17.1989 18.2483 16.9713 18.3283 16.7817 18.4671C16.3297 18.7982 15.8416 19.0829 15.3245 19.3142C15.113 19.4089 14.9327 19.564 14.8202 19.7666L14.0047 21.236C13.7403 21.7123 13.2384 22.0078 12.6937 22.0078H11.4312C10.8866 22.0078 10.3847 21.7123 10.1203 21.236L9.30468 19.7665C9.19222 19.5639 9.01191 19.4088 8.80042 19.3142C8.28329 19.0828 7.79519 18.798 7.34316 18.467C7.15362 18.3282 6.92597 18.2482 6.69111 18.253L4.96175 18.2886C4.41733 18.2998 3.90963 18.0148 3.63543 17.5442L3.01663 16.4822C2.739 16.0057 2.74515 15.4152 3.03264 14.9446L3.95631 13.4327C4.07699 13.2351 4.12309 13.002 4.10154 12.7715C4.05437 12.267 4.05438 11.7486 4.10154 11.244C4.12308 11.0135 4.07699 10.7805 3.95631 10.5829Z","stroke":"currentColor","strokeWidth":"1.5"}],["circle",{"cx":"12.0625","cy":"12.0078","r":"3.5","stroke":"currentColor","strokeWidth":"1.5"}]],"share-08":[["path",{"d":"M21 6.5C21 8.15685 19.6569 9.5 18 9.5C16.3431 9.5 15 8.15685 15 6.5C15 4.84315 16.3431 3.5 18 3.5C19.6569 3.5 21 4.84315 21 6.5Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M9 12C9 13.6569 7.65685 15 6 15C4.34315 15 3 13.6569 3 12C3 10.3431 4.34315 9 6 9C7.65685 9 9 10.3431 9 12Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M21 17.5C21 19.1569 19.6569 20.5 18 20.5C16.3431 20.5 15 19.1569 15 17.5C15 15.8431 16.3431 14.5 18 14.5C19.6569 14.5 21 15.8431 21 17.5Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M8.72852 10.7495L15.2285 7.75M8.72852 13.25L15.2285 16.2495","stroke":"currentColor","strokeWidth":"1.5"}]],"shield-01":[["path",{"d":"M18.7088 3.49534C16.8165 2.55382 14.5009 2 12 2C9.4991 2 7.1835 2.55382 5.29116 3.49534C4.36318 3.95706 3.89919 4.18792 3.4496 4.91378C3 5.63965 3 6.34248 3 7.74814V11.2371C3 16.9205 7.54236 20.0804 10.173 21.4338C10.9067 21.8113 11.2735 22 12 22C12.7265 22 13.0933 21.8113 13.8269 21.4338C16.4576 20.0804 21 16.9205 21 11.2371L21 7.74814C21 6.34249 21 5.63966 20.5504 4.91378C20.1008 4.18791 19.6368 3.95706 18.7088 3.49534Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"sidebar-left":[["path",{"d":"M2 12C2 8.31087 2 6.4663 2.81382 5.15877C3.1149 4.67502 3.48891 4.25427 3.91891 3.91554C5.08116 3 6.72077 3 10 3H14C17.2792 3 18.9188 3 20.0811 3.91554C20.5111 4.25427 20.8851 4.67502 21.1862 5.15877C22 6.4663 22 8.31087 22 12C22 15.6891 22 17.5337 21.1862 18.8412C20.8851 19.325 20.5111 19.7457 20.0811 20.0845C18.9188 21 17.2792 21 14 21H10C6.72077 21 5.08116 21 3.91891 20.0845C3.48891 19.7457 3.1149 19.325 2.81382 18.8412C2 17.5337 2 15.6891 2 12Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M9.5 3L9.5 21","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M5 7H6M5 10H6","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"sidebar-right":[["path",{"d":"M2 12C2 8.3109 2 6.46633 2.81382 5.1588C3.1149 4.67505 3.48891 4.2543 3.91891 3.91557C5.08116 3.00003 6.72077 3.00003 10 3.00003H14C17.2792 3.00003 18.9188 3.00003 20.0811 3.91557C20.5111 4.2543 20.8851 4.67505 21.1862 5.1588C22 6.46633 22 8.3109 22 12C22 15.6892 22 17.5337 21.1862 18.8413C20.8851 19.325 20.5111 19.7458 20.0811 20.0845C18.9188 21 17.2792 21 14 21H10C6.72077 21 5.08116 21 3.91891 20.0845C3.48891 19.7458 3.1149 19.325 2.81382 18.8413C2 17.5337 2 15.6892 2 12Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M14.5 3.00003L14.5 21","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M18 7.00006H19M18 10.0001H19","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"sliders-horizontal":[["path",{"d":"M2.99982 12.0002H10.9998","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M13.9998 5.00015L20.9998 5.00015","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M11.9998 19.0002L20.9998 19.0002","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M2.99982 5.00015H9.99982M9.99982 5.00015V3.00015M9.99982 5.00015V7.00015","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M2.99982 19.0002H7.99982M7.99982 19.0002V17.0002M7.99982 19.0002V21.0002","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M14.9998 12.0002L20.9998 12.0002M14.9998 12.0002V10.0002M14.9998 12.0002V14.0002","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"smart-phone-01":[["path",{"d":"M13.5 2H10.5C8.14298 2 6.96447 2 6.23223 2.73223C5.5 3.46447 5.5 4.64298 5.5 7V17C5.5 19.357 5.5 20.5355 6.23223 21.2678C6.96447 22 8.14298 22 10.5 22H13.5C15.857 22 17.0355 22 17.7678 21.2678C18.5 20.5355 18.5 19.357 18.5 17V7C18.5 4.64298 18.5 3.46447 17.7678 2.73223C17.0355 2 15.857 2 13.5 2Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12.125 19H12M12.25 19C12.25 19.1381 12.1381 19.25 12 19.25C11.8619 19.25 11.75 19.1381 11.75 19C11.75 18.8619 11.8619 18.75 12 18.75C12.1381 18.75 12.25 18.8619 12.25 19Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"sparkles":[["path",{"d":"M15 2L15.5387 4.39157C15.9957 6.42015 17.5798 8.00431 19.6084 8.46127L22 9L19.6084 9.53873C17.5798 9.99569 15.9957 11.5798 15.5387 13.6084L15 16L14.4613 13.6084C14.0043 11.5798 12.4202 9.99569 10.3916 9.53873L8 9L10.3916 8.46127C12.4201 8.00431 14.0043 6.42015 14.4613 4.39158L15 2Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M7 12L7.38481 13.7083C7.71121 15.1572 8.84275 16.2888 10.2917 16.6152L12 17L10.2917 17.3848C8.84275 17.7112 7.71121 18.8427 7.38481 20.2917L7 22L6.61519 20.2917C6.28879 18.8427 5.15725 17.7112 3.70827 17.3848L2 17L3.70827 16.6152C5.15725 16.2888 6.28879 15.1573 6.61519 13.7083L7 12Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}]],"square-lock-02":[["path",{"d":"M12 14.5V17.5M13 14.5C13 15.0523 12.5523 15.5 12 15.5C11.4477 15.5 11 15.0523 11 14.5C11 13.9477 11.4477 13.5 12 13.5C12.5523 13.5 13 13.9477 13 14.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M16.5 9V6.5C16.5 4.01472 14.4853 2 12 2C9.51471 2 7.49999 4.01472 7.49999 6.5V9","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M4.2678 18.8447C4.49268 20.515 5.87612 21.8235 7.55965 21.9009C8.97627 21.966 10.4153 22 12 22C13.5847 22 15.0237 21.966 16.4403 21.9009C18.1239 21.8235 19.5073 20.515 19.7322 18.8447C19.8789 17.7547 20 16.6376 20 15.5C20 14.3624 19.8789 13.2453 19.7322 12.1553C19.5073 10.485 18.1239 9.17649 16.4403 9.09909C15.0237 9.03397 13.5847 9 12 9C10.4153 9 8.97627 9.03397 7.55965 9.09909C5.87612 9.17649 4.49268 10.485 4.2678 12.1553C4.12104 13.2453 3.99999 14.3624 3.99999 15.5C3.99999 16.6376 4.12104 17.7547 4.2678 18.8447Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"star":[["path",{"d":"M12.7972 2.90494C13.2554 3.57043 13.9479 4.70769 14.6514 6.04507C15.1942 7.07701 15.4657 7.59298 15.8551 7.86959C16.2444 8.14621 16.812 8.2313 17.9472 8.40149C19.5204 8.63736 20.6806 8.89214 21.3467 9.05516C21.735 9.15017 21.9976 9.50036 21.9976 9.9001C21.9976 10.1262 21.9127 10.344 21.7606 10.5113C21.0637 11.2777 20.3487 12.0836 19.4701 12.961C18.605 13.8249 18.1724 14.2569 18.0253 14.7261C17.8781 15.1954 17.9834 15.7792 18.1939 16.9469C18.3735 17.9433 18.5569 19.1306 18.6921 20.4219C18.7528 21.0024 18.2921 21.5 17.7085 21.5C17.6522 21.5 17.5967 21.4962 17.542 21.4824C17.0502 21.3578 15.919 20.7845 14.1246 19.7243C13.0722 19.1025 12.5461 18.7917 11.9993 18.7917C11.4526 18.7917 10.9265 19.1026 9.87427 19.7244C8.08025 20.7845 6.94977 21.3578 6.45797 21.4824C6.40334 21.4962 6.34784 21.5 6.29148 21.5C5.70788 21.5 5.24716 21.0024 5.30793 20.4219C5.44314 19.1306 5.6265 17.9433 5.80612 16.9469C6.01661 15.7792 6.12186 15.1954 5.97471 14.7261C5.82756 14.2569 5.395 13.8249 4.52987 12.961C3.65132 12.0836 2.93633 11.2777 2.23944 10.5113C2.08729 10.344 2.00244 10.1262 2.00244 9.9001C2.00244 9.50036 2.265 9.15017 2.65328 9.05516C3.31945 8.89214 4.4796 8.63736 6.05284 8.40149C7.18801 8.2313 7.75559 8.14621 8.14498 7.86958C8.53437 7.59295 8.80577 7.07698 9.34859 6.04505C10.0521 4.70768 10.7445 3.57044 11.2026 2.90495C11.3825 2.64364 11.6827 2.5 11.9999 2.5C12.3171 2.5 12.6173 2.64364 12.7972 2.90494Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"sticky-note-01":[["path",{"d":"M12.5 5H11.5C7.72876 5 5.84315 5 4.67157 6.17157C3.5 7.34315 3.5 9.22876 3.5 13V14C3.5 17.7712 3.5 19.6569 4.67157 20.8284C5.84315 22 7.72876 22 11.5 22L12.5 22C16.2712 22 18.1569 22 19.3284 20.8284C20.5 19.6569 20.5 17.7712 20.5 14V13C20.5 9.22876 20.5 7.34315 19.3284 6.17157C18.1569 5 16.2712 5 12.5 5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M11 7.5C11 8.32843 11.6716 9 12.5 9C13.3284 9 14 8.32843 14 7.5V4C14 2.89543 13.1046 2 12 2C10.8954 2 10 2.89543 10 4V5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M7.5 17.5H12.5M7.5 13.5H16.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"stop":[["path",{"d":"M4 12C4 8.72077 4 7.08116 4.81382 5.91891C5.1149 5.48891 5.48891 5.1149 5.91891 4.81382C7.08116 4 8.72077 4 12 4C15.2792 4 16.9188 4 18.0811 4.81382C18.5111 5.1149 18.8851 5.48891 19.1862 5.91891C20 7.08116 20 8.72077 20 12C20 15.2792 20 16.9188 19.1862 18.0811C18.8851 18.5111 18.5111 18.8851 18.0811 19.1862C16.9188 20 15.2792 20 12 20C8.72077 20 7.08116 20 5.91891 19.1862C5.48891 18.8851 5.1149 18.5111 4.81382 18.0811C4 16.9188 4 15.2792 4 12Z","stroke":"currentColor","strokeWidth":"1.5"}]],"tick-02":[["path",{"d":"M5 14L8.5 17.5L19 6.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"upload-01":[["path",{"d":"M2.99994 17C2.99994 17.93 2.99994 18.395 3.10216 18.7765C3.37956 19.8117 4.18821 20.6204 5.22348 20.8978C5.60498 21 6.06997 21 6.99994 21L16.9999 21C17.9299 21 18.3949 21 18.7764 20.8978C19.8117 20.6204 20.6203 19.8117 20.8977 18.7765C20.9999 18.395 20.9999 17.93 20.9999 17","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M16.5 7.49993C16.5 7.49993 13.1858 2.99997 12 2.99996C10.8141 2.99995 7.50002 7.49996 7.50002 7.49996M12 3.99996V16","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"user":[["path",{"d":"M20 21.0001C19.713 17.269 16.7289 14.3151 12.995 14.0662L12 13.9999C11.6446 14.0096 11.3134 14.0225 11.0008 14.0378C7.3 14.2192 4.28417 17.3057 4 21.0001","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["circle",{"cx":"12","cy":"6.99988","r":"4","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"user-circle":[["path",{"d":"M18.4984 19.1511C17.3377 17.4018 15.2947 16.2009 12.9313 16.0569L11.9984 16C11.6652 16.0083 11.3547 16.0194 11.0617 16.0325C8.71722 16.1376 6.66598 17.3796 5.5 19.1511","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M14.9961 10C14.9961 11.6569 13.6529 13 11.9961 13C10.3392 13 8.99609 11.6569 8.99609 10C8.99609 8.34315 10.3392 7 11.9961 7C13.6529 7 14.9961 8.34315 14.9961 10Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M22 12C22 17.5228 17.5228 22 12 22C6.47715 22 2 17.5228 2 12C2 6.47715 6.47715 2 12 2C17.5228 2 22 6.47715 22 12Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"user-group":[["path",{"d":"M18.4995 20.5C18.2663 17.5685 15.8417 15.2477 12.808 15.0521L11.9995 15C11.7107 15.0076 11.4416 15.0178 11.1877 15.0298C8.18075 15.1723 5.7304 17.5974 5.49951 20.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M15.2495 9.25C15.2495 11.0449 13.7944 12.5 11.9995 12.5C10.2046 12.5 8.74952 11.0449 8.74952 9.25C8.74952 7.45507 10.2046 6 11.9995 6C13.7944 6 15.2495 7.45507 15.2495 9.25Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M5.50249 8.5C5.17908 7.99485 4.99158 7.39432 4.99158 6.75C4.99158 4.95507 6.44665 3.5 8.24157 3.5C8.68752 3.5 9.1125 3.58982 9.49939 3.75235","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M18.4963 8.5C18.8197 7.99485 19.0072 7.39432 19.0072 6.75C19.0072 4.95507 17.5521 3.5 15.7572 3.5C15.3113 3.5 14.8863 3.58982 14.4994 3.75235","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M22.0007 17.9996C21.8208 15.7374 19.9995 13.5 17.9995 13","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M1.99927 17.9996C2.17923 15.7374 4.00049 13.5 6.00049 13","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"video-01":[["path",{"d":"M2 11C2 7.70017 2 6.05025 3.02513 5.02513C4.05025 4 5.70017 4 9 4H10C13.2998 4 14.9497 4 15.9749 5.02513C17 6.05025 17 7.70017 17 11V13C17 16.2998 17 17.9497 15.9749 18.9749C14.9497 20 13.2998 20 10 20H9C5.70017 20 4.05025 20 3.02513 18.9749C2 17.9497 2 16.2998 2 13V11Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M17 8.90585L17.1259 8.80196C19.2417 7.05623 20.2996 6.18336 21.1498 6.60482C22 7.02628 22 8.42355 22 11.2181V12.7819C22 15.5765 22 16.9737 21.1498 17.3952C20.2996 17.8166 19.2417 16.9438 17.1259 15.198L17 15.0941","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["circle",{"cx":"11.5","cy":"9.5","r":"1.5","stroke":"currentColor","strokeWidth":"1.5"}]],"view":[["path",{"d":"M21.544 11.045C21.848 11.4713 22 11.6845 22 12C22 12.3155 21.848 12.5287 21.544 12.955C20.1779 14.8706 16.6892 19 12 19C7.31078 19 3.8221 14.8706 2.45604 12.955C2.15201 12.5287 2 12.3155 2 12C2 11.6845 2.15201 11.4713 2.45604 11.045C3.8221 9.12944 7.31078 5 12 5C16.6892 5 20.1779 9.12944 21.544 11.045Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M15 12C15 10.3431 13.6569 9 12 9C10.3431 9 9 10.3431 9 12C9 13.6569 10.3431 15 12 15C13.6569 15 15 13.6569 15 12Z","stroke":"currentColor","strokeWidth":"1.5"}]],"zap":[["path",{"d":"M8.62814 12.6736H8.16918C6.68545 12.6736 5.94358 12.6736 5.62736 12.1844C5.31114 11.6953 5.61244 11.0138 6.21504 9.65083L8.02668 5.55323C8.57457 4.314 8.84852 3.69438 9.37997 3.34719C9.91142 3 10.5859 3 11.935 3H14.0244C15.6632 3 16.4826 3 16.7916 3.53535C17.1007 4.0707 16.6942 4.78588 15.8811 6.21623L14.8092 8.10188C14.405 8.81295 14.2029 9.16849 14.2057 9.45952C14.2094 9.83775 14.4105 10.1862 14.7354 10.377C14.9854 10.5239 15.3927 10.5239 16.2074 10.5239C17.2373 10.5239 17.7523 10.5239 18.0205 10.7022C18.3689 10.9338 18.5513 11.3482 18.4874 11.7632C18.4382 12.0826 18.0918 12.4656 17.399 13.2317L11.8639 19.3523C10.7767 20.5545 10.2331 21.1556 9.86807 20.9654C9.50303 20.7751 9.67833 19.9822 10.0289 18.3962L10.7157 15.2896C10.9826 14.082 11.1161 13.4782 10.7951 13.0759C10.4741 12.6736 9.85877 12.6736 8.62814 12.6736Z","stroke":"currentColor","strokeLinejoin":"round","strokeWidth":"1.5"}]]};
  // Added for the explore page's theme button, from the same Hugeicons set (@hugeicons/core-free-icons 4.4.0).
  ICON_NODES['sun-03'] = [["path",{"d":"M17 12C17 14.7614 14.7614 17 12 17C9.23858 17 7 14.7614 7 12C7 9.23858 9.23858 7 12 7C14.7614 7 17 9.23858 17 12Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M12 2V3.5M12 20.5V22M19.0708 19.0713L18.0101 18.0106M5.98926 5.98926L4.9286 4.9286M22 12H20.5M3.5 12H2M19.0713 4.92871L18.0106 5.98937M5.98975 18.0107L4.92909 19.0714","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}]];
  ICON_NODES['moon-02'] = [["path",{"d":"M21.5 14.0784C20.3003 14.7189 18.9301 15.0821 17.4751 15.0821C12.7491 15.0821 8.91792 11.2509 8.91792 6.52485C8.91792 5.06986 9.28105 3.69968 9.92163 2.5C5.66765 3.49698 2.5 7.31513 2.5 11.8731C2.5 17.1899 6.8101 21.5 12.1269 21.5C16.6849 21.5 20.503 18.3324 21.5 14.0784Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]];

  function Icon(p) {
    var size = p.size == null ? 16 : p.size;
    var nodes = ICON_NODES[p.name] || [];
    return h('svg', {
      className: cx('hs-icon', p.className), width: size, height: size, viewBox: '0 0 24 24',
      fill: p.filled ? 'currentColor' : 'none',
      role: p.label ? 'img' : undefined, 'aria-label': p.label, 'aria-hidden': p.label ? undefined : true,
      style: p.style
    }, nodes.map(function (n, i) {
      var a = Object.assign({ key: i }, n[1]);
      if (p.strokeWidth != null && a.strokeWidth != null) a.strokeWidth = p.strokeWidth;
      return h(n[0], a);
    }));
  }
  Icon.names = Object.keys(ICON_NODES);

  function Spinner(p) {
    var size = p.size || 16;
    return h('span', { className: cx('hs-spinner', p.className), style: { width: size, height: size }, role: 'status', 'aria-label': p.label || 'Working' });
  }

  function StatusDot(p) {
    var tone = p.tone || 'offline';
    return h('span', { className: cx('hs-dot', 'hs-dot-' + tone, p.className), role: 'img', 'aria-label': p.label || tone });
  }

  function Avatar(p) {
    var size = p.size || 24;
    var initials = (p.name || '').split(/\s+/).map(function (w) { return w.charAt(0); }).join('').slice(0, size < 24 ? 1 : 2).toUpperCase();
    return h('span', {
      className: cx('hs-avatar', p.tone === 'soft' && 'hs-avatar-soft', p.className), role: 'img', 'aria-label': p.name,
      style: { width: size, height: size, fontSize: Math.round(size * (size < 24 ? 0.5 : 0.38)) }
    }, p.src ? h('img', { src: p.src, alt: '' }) : initials);
  }

  function Kbd(p) {
    return h('kbd', { className: cx('hs-kbd', p.tone === 'inverse' && 'hs-kbd-inverse', p.className) }, p.children);
  }

  function Button(p) {
    var variant = p.variant || 'secondary', size = p.size || 'md';
    var rest = omit(p, ['variant', 'size', 'icon', 'trailingIcon', 'block', 'className', 'children']);
    return h('button', Object.assign({ type: 'button' }, rest, {
      className: cx('hs-btn', 'hs-btn-' + variant, 'hs-btn-' + size, p.block && 'hs-btn-block', p.className)
    }),
      p.icon ? h(Icon, { name: p.icon, size: 16 }) : null,
      p.children != null ? h('span', { className: 'hs-btn-label' }, p.children) : null,
      p.trailingIcon ? h(Icon, { name: p.trailingIcon, size: 14 }) : null);
  }

  function IconButton(p) {
    var variant = p.variant || 'ghost', size = p.size || 'md';
    var rest = omit(p, ['variant', 'size', 'icon', 'iconSize', 'label', 'pressed', 'className', 'children']);
    var px = p.iconSize || (size === 'sm' ? 14 : size === 'lg' ? 18 : 16);
    return h('button', Object.assign({ type: 'button', 'aria-label': p.label }, rest, {
      'aria-pressed': p.pressed == null ? undefined : !!p.pressed,
      className: cx('hs-iconbtn', 'hs-iconbtn-' + variant, 'hs-iconbtn-' + size, p.className)
    }), p.children != null ? p.children : h(Icon, { name: p.icon, size: px }));
  }

  function SegmentedControl(p) {
    var options = p.options || [];
    var st = useControlled(p.value, p.defaultValue != null ? p.defaultValue : (options[0] && options[0].value), p.onChange);
    return h('div', { className: cx('hs-seg', p.className), role: 'tablist', 'aria-label': p.label },
      options.map(function (o) {
        var on = o.value === st[0];
        return h('button', {
          key: o.value, type: 'button', role: 'tab', 'aria-selected': on, className: 'hs-seg-item',
          onClick: function () { st[1](o.value); }
        }, o.label);
      }));
  }

  function Tabs(p) {
    var items = p.items || [];
    var first = items.filter(function (it) { return !it.divider && !it.menu; })[0];
    var st = useControlled(p.value, p.defaultValue != null ? p.defaultValue : (first && first.value), p.onChange);
    return h('div', { className: cx('hs-tabs', p.className), role: 'tablist', 'aria-label': p.label },
      items.map(function (it, i) {
        if (it.divider) return h('span', { key: 'd' + i, className: 'hs-tabs-divider', 'aria-hidden': true });
        if (it.menu) {
          return h('button', { key: it.value, type: 'button', className: 'hs-tab hs-tab-menu', 'aria-haspopup': 'menu', onClick: it.onClick },
            it.label, h(Icon, { name: 'arrow-down-01', size: 12 }));
        }
        var on = it.value === st[0];
        return h('button', {
          key: it.value, type: 'button', role: 'tab', 'aria-selected': on, className: 'hs-tab',
          onClick: function () { st[1](it.value); }
        }, it.label);
      }));
  }

  function TabStrip(p) {
    var tabs = p.tabs || [];
    var st = useControlled(p.value, p.defaultValue != null ? p.defaultValue : (tabs[0] && tabs[0].id), p.onChange);
    return h('div', { className: cx('hs-tabstrip', p.className) },
      h('div', { className: 'hs-tabstrip-tabs', role: 'tablist', 'aria-label': p.label },
        tabs.map(function (t) {
          var on = t.id === st[0];
          return h('div', { key: t.id, className: 'hs-doctab', 'data-selected': on ? '' : undefined },
            h('button', {
              type: 'button', role: 'tab', 'aria-selected': on, className: 'hs-doctab-main',
              onClick: function () { st[1](t.id); }
            },
              t.icon ? h(Icon, { name: t.icon, size: 14 }) : null,
              h('span', { className: 'hs-doctab-label' }, t.label)),
            p.onClose ? h('button', {
              type: 'button', className: 'hs-doctab-close', 'aria-label': 'Close ' + t.label,
              onClick: function () { p.onClose(t.id); }
            }, h(Icon, { name: 'cancel-01', size: 12 })) : null);
        }),
        p.onAdd ? h(IconButton, { icon: 'add-01', label: 'New tab', size: 'sm', onClick: p.onAdd }) : null),
      p.actions != null ? h('div', { className: 'hs-tabstrip-actions' }, p.actions) : null);
  }

  function NavItem(p) {
    var rest = omit(p, ['icon', 'selected', 'trailing', 'className', 'children']);
    return h('button', Object.assign({ type: 'button' }, rest, {
      className: cx('hs-nav', p.className), 'aria-current': p.selected ? 'page' : undefined
    }),
      p.icon ? h(Icon, { name: p.icon, size: 16 }) : null,
      h('span', { className: 'hs-nav-label' }, p.children),
      p.trailing != null ? h('span', { className: 'hs-nav-trailing' }, p.trailing) : null);
  }

  function SidebarSection(p) {
    return h('div', { className: cx('hs-section', p.className) },
      h('div', { className: 'hs-section-head' },
        h('span', { className: 'hs-section-label' }, p.label,
          p.collapsible ? h(Icon, { name: 'arrow-right-01', size: 12 }) : null),
        p.action != null ? p.action : null),
      p.children);
  }

  function ThreadItem(p) {
    var rest = omit(p, ['selected', 'busy', 'trailing', 'className', 'children']);
    return h('button', Object.assign({ type: 'button' }, rest, {
      className: cx('hs-thread', p.className), 'aria-current': p.selected ? 'true' : undefined
    }),
      h('span', { className: 'hs-thread-label' }, p.children),
      p.busy ? h(Spinner, { size: 14 }) : (p.trailing != null ? p.trailing : null));
  }

  function AppShell(p) {
    return h('div', { className: cx('hs-shell', p.className), style: p.style },
      h('aside', { className: 'hs-sidebar' }, p.sidebar),
      h('main', { className: 'hs-panel' }, p.children));
  }

  function Composer(p) {
    var st = useControlled(p.value, p.defaultValue || '', p.onChange);
    var text = String(st[0] == null ? '' : st[0]);
    var has = text.trim().length > 0;
    var inline = p.layout === 'inline';
    var mode = p.busy ? 'stop' : (has || p.voice === false) ? 'send' : 'voice';
    function submit() { if (has && p.onSubmit) p.onSubmit(text); }
    var input = h('textarea', {
      className: 'hs-composer-input', rows: p.rows || 1, placeholder: p.placeholder, value: text,
      'aria-label': p.label || p.placeholder,
      onChange: function (e) { st[1](e.target.value); },
      onKeyDown: function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }
    });
    var add = h(IconButton, { icon: 'add-01', iconSize: 20, label: 'Add', onClick: p.onAdd });
    var mic = p.mic === false ? null : h(IconButton, { icon: 'mic-01', label: 'Dictate', onClick: p.onDictate });
    var primary = mode === 'stop'
      ? h(IconButton, { variant: 'solid', label: 'Stop', onClick: p.onStop }, h('span', { className: 'hs-stop-glyph' }))
      : mode === 'send'
        ? h(IconButton, { variant: p.accent ? 'accent' : 'solid', icon: 'arrow-up-02', label: 'Send', disabled: !has, onClick: submit })
        : h(IconButton, { variant: 'solid', icon: 'audio-wave-01', label: 'Voice', onClick: p.onVoice });
    return h('div', { className: cx('hs-composer-wrap', p.className) },
      h('div', { className: cx('hs-composer', inline && 'hs-composer-inline') },
        inline ? add : input,
        inline ? input : null,
        inline
          ? h('div', { className: 'hs-composer-end' }, mic, primary)
          : h('div', { className: 'hs-composer-bar' }, add, h('span', { className: 'hs-composer-spacer' }),
            p.meta != null ? h('span', { className: 'hs-composer-meta' }, p.meta) : null, mic, primary)),
      p.tray != null ? h('div', { className: 'hs-composer-tray' }, p.tray) : null);
  }

  function SearchField(p) {
    var size = p.size || 'md';
    var rest = omit(p, ['size', 'className', 'shortcut']);
    return h('label', { className: cx('hs-search', 'hs-search-' + size, p.className) },
      h(Icon, { name: 'search-01', size: 16 }),
      h('input', Object.assign({ type: 'text', 'aria-label': p.placeholder }, rest, { className: 'hs-search-input' })),
      p.shortcut ? h(Kbd, null, p.shortcut) : null);
  }

  function ResultList(p) {
    return h('div', { className: cx('hs-results', p.className), role: 'listbox', 'aria-label': p.label || 'Suggestions' },
      (p.items || []).map(function (it, i) {
        return h('button', {
          key: it.id || i, type: 'button', role: 'option', 'aria-selected': it.id != null && it.id === p.activeId, className: 'hs-result',
          onClick: function () { if (p.onSelect) p.onSelect(it); }
        },
          h('span', { className: 'hs-result-media' }, it.media != null ? it.media : h(Icon, { name: it.icon || 'globe-02', size: 16 })),
          h('span', { className: 'hs-result-title' }, it.title),
          it.detail ? h('span', { className: 'hs-result-detail' }, '\u2014 ' + it.detail) : null);
      }));
  }

  function Menu(p) {
    return h('div', {
      className: cx('hs-menu', p.className), role: 'menu', 'aria-label': p.label,
      style: Object.assign({ width: p.width }, p.style)
    }, p.children);
  }
  function MenuItem(p) {
    return h('button', {
      type: 'button', role: 'menuitem', disabled: p.disabled, onClick: p.onClick,
      'data-highlighted': p.highlighted ? '' : undefined,
      className: cx('hs-menu-item', p.description != null && 'hs-menu-item-2', p.className)
    },
      p.media != null ? h('span', { className: 'hs-menu-media' }, p.media) : p.icon ? h(Icon, { name: p.icon, size: 16 }) : null,
      h('span', { className: 'hs-menu-text' },
        h('span', { className: 'hs-menu-title' }, p.children),
        p.description != null ? h('span', { className: 'hs-menu-desc' }, p.description) : null),
      p.trailing != null ? h('span', { className: 'hs-menu-trailing' }, p.trailing) : null,
      p.shortcut ? h('span', { className: 'hs-menu-shortcut' }, p.shortcut) : null,
      p.trailingIcon ? h(Icon, { name: p.trailingIcon, size: 14, className: 'hs-menu-ticon' }) : null,
      p.submenu ? h(Icon, { name: 'arrow-right-01', size: 14, className: 'hs-menu-ticon' }) : null);
  }
  function MenuSeparator() {
    return h('div', { className: 'hs-menu-sep', role: 'separator' });
  }
  function MenuLabel(p) {
    return h('div', { className: 'hs-menu-label' }, p.children);
  }

  function CommandPalette(p) {
    var groups = p.groups || [];
    var q = useControlled(p.query, p.defaultQuery || '', p.onQueryChange);
    var f = useControlled(p.filter, p.defaultFilter != null ? p.defaultFilter : (p.filters && p.filters[0]), p.onFilterChange);
    var field = h('input', {
        className: 'hs-palette-input', type: 'text', placeholder: p.placeholder, value: q[0], ref: p.inputRef, autoFocus: p.autoFocus,
        'aria-label': p.placeholder || 'Search', onChange: function (e) { q[1](e.target.value); }, onKeyDown: p.onInputKeyDown,
        role: 'combobox', 'aria-expanded': true, 'aria-autocomplete': 'list', 'aria-activedescendant': p.activeId != null ? 'hs-pal-' + p.activeId : undefined
      });
    var list = h('div', { className: 'hs-palette-list', role: 'listbox' },
        p.empty != null && !groups.some(function (g) { return g.items && g.items.length; }) ? h('div', { className: 'hs-palette-empty' }, p.empty) : null,
        groups.map(function (g, gi) {
          if (!g.items || !g.items.length) return null;
          return h('div', { key: gi, className: 'hs-palette-group', role: 'group', 'aria-label': g.label },
            g.label ? h('div', { className: 'hs-palette-label' }, g.label) : null,
            g.items.map(function (it, i) {
              var active = p.activeId != null ? it.id === p.activeId : (gi === 0 && i === 0);
              return h('button', {
                key: it.id || i, id: it.id != null ? 'hs-pal-' + it.id : undefined, type: 'button', role: 'option', 'aria-selected': active, className: 'hs-palette-item', tabIndex: -1,
                onMouseMove: p.onItemHover ? function () { p.onItemHover(it); } : undefined,
                onClick: function () { if (p.onSelect) p.onSelect(it); }
              },
                it.media != null ? it.media : h(Icon, { name: it.icon || 'message-01', size: 16 }),
                h('span', { className: 'hs-palette-text' }, it.label),
                it.hint ? h('span', { className: 'hs-palette-hint' }, it.hint) : null,
                it.shortcut ? h(Kbd, null, it.shortcut) : null);
            }));
        }));
    // `icon`: a glyph before the field. `preview`: what the active item is, beside the list (null: an empty side).
    return h('div', { className: cx('hs-palette', p.preview !== undefined && 'hs-palette-split', p.className), role: 'dialog', 'aria-label': p.label || p.placeholder || 'Search' },
      p.icon ? h('label', { className: 'hs-palette-field' }, h(Icon, { name: p.icon, size: 20 }), field) : field,
      p.preview !== undefined ? h('div', { className: 'hs-palette-body' }, list, h('div', { className: 'hs-palette-preview', inert: true }, p.preview)) : list,
      p.filters ? h('div', { className: 'hs-palette-foot', role: 'tablist', 'aria-label': 'Filter results' },
        p.filters.map(function (name) {
          return h('button', {
            key: name, type: 'button', role: 'tab', 'aria-selected': name === f[0], className: 'hs-palette-tab',
            onClick: function () { f[1](name); }
          }, name);
        })) : null);
  }

  /* SearchDialog: CommandPalette over scrim, filtering as you type, arrows and Enter to pick, Escape or a click outside to close. */
  function SearchDialog(p) {
    var q = useState(''), act = useState(0), input = useRef(null), list = useRef(null);
    var open = !!p.open;
    useEffect(function () { if (open) { q[1](''); act[1](0); } }, [open]);
    useEffect(function () {
      if (!open) return;
      var prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
      var back = document.activeElement;
      var t = setTimeout(function () { if (input.current) input.current.focus(); }, 0);
      return function () { clearTimeout(t); document.body.style.overflow = prev; if (back && back.focus) back.focus(); };
    }, [open]);
    if (!open) return null;
    var needle = q[0].trim().toLowerCase();
    var flat = [];
    var groups = (p.groups || []).map(function (g, gi) {
      var items = (g.items || []).map(function (it, i) { return it.id != null ? it : Object.assign({}, it, { id: 'g' + gi + 'i' + i }); })
        .filter(function (it) {
          if (!needle || p.filter === false) return true;
          var hay = [typeof it.label === 'string' ? it.label : '', it.hint || '', (it.keywords || []).join(' ')].join(' ').toLowerCase();
          return hay.indexOf(needle) !== -1;
        });
      items.forEach(function (it) { flat.push(it); });
      return Object.assign({}, g, { items: items });
    });
    var a = Math.min(act[0], Math.max(flat.length - 1, 0));
    var current = flat[a];
    function pick(it) { if (!it) return; if (p.onSelect) p.onSelect(it); if (p.onClose) p.onClose(); }
    function key(e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        var n = flat.length; if (!n) return;
        var next = (a + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; act[1](next);
        setTimeout(function () { var el = list.current && list.current.querySelector('[aria-selected="true"]'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); }, 0);
      } else if (e.key === 'Enter') { e.preventDefault(); pick(current); }
    }
    var node = h('div', {
      className: cx('hs-searchdlg', p.className), ref: list,
      onMouseDown: function (e) { if (e.target === e.currentTarget && p.onClose) p.onClose(); },
      onKeyDown: function (e) { if (e.key === 'Escape') { e.stopPropagation(); if (p.onClose) p.onClose(); } }
    }, h(CommandPalette, {
      label: p.label || 'Search', placeholder: p.placeholder || 'Search', groups: groups, activeId: current ? current.id : '__none',
      icon: 'search-01', preview: p.preview ? (current ? p.preview(current) : null) : undefined,
      query: q[0], onQueryChange: function (v) { q[1](v); act[1](0); }, inputRef: input, onInputKeyDown: key,
      onItemHover: function (it) { var i = flat.indexOf(it); if (i !== -1 && i !== a) act[1](i); },
      onSelect: pick, filters: p.filters, filter: p.filterTab, onFilterChange: p.onFilterChange,
      empty: q[0] ? (p.emptyLabel || 'Nothing matches “' + q[0].trim() + '”') : (p.emptyLabel || 'Nothing to search yet')
    }));
    return window.ReactDOM && ReactDOM.createPortal ? ReactDOM.createPortal(node, document.querySelector("[data-ds-root]") || document.body) : node;
  }

  function Tooltip(p) {
    return h('span', { className: cx('hs-tooltip', p.className), role: 'tooltip' },
      h('span', null, p.children),
      p.shortcut ? h(Kbd, { tone: 'inverse' }, p.shortcut) : null);
  }

  function Message(p) {
    var role = p.role || 'assistant';
    var variant = p.variant || (role === 'user' ? 'bubble' : 'plain');
    return h('div', { className: cx('hs-msg', 'hs-msg-' + role, 'hs-msg-' + variant, p.className) },
      h('div', { className: 'hs-msg-body hs-prose' }, p.children));
  }
  function Timestamp(p) {
    return h('div', { className: 'hs-timestamp' }, p.children);
  }
  function Code(p) {
    var text = p.plain ? null : textOf(p.children);
    return h('code', { className: cx('hs-code', p.className) }, text != null ? tintCode(text) : p.children);
  }

  function ActivityLog(p) {
    var s = useState(p.defaultOpen !== false);
    return h('div', { className: cx('hs-activity', p.className) },
      h('button', {
        type: 'button', className: 'hs-activity-head', 'aria-expanded': s[0],
        onClick: function () { s[1](!s[0]); }
      },
        p.media != null ? p.media : h(Icon, { name: p.icon || 'computer-terminal-01', size: 16 }),
        h('span', null, p.title),
        h(Icon, { name: 'arrow-down-01', size: 12, className: 'hs-activity-chevron' })),
      s[0] && p.children != null ? h('div', { className: 'hs-activity-steps' }, p.children) : null);
  }
  function ActivityStep(p) {
    return h('div', { className: 'hs-activity-step' },
      p.busy ? h('span', { className: 'hs-activity-busy' }, h(Spinner, { size: 14 })) : p.media != null ? p.media : h(Icon, { name: p.icon || 'record', size: 16 }),
      h('span', null, p.children));
  }

  function SuggestionRow(p) {
    var rest = omit(p, ['icon', 'media', 'className', 'children']);
    return h('button', Object.assign({ type: 'button' }, rest, { className: cx('hs-suggest', p.className) }),
      h('span', { className: 'hs-suggest-media' }, p.media != null ? p.media : h(Icon, { name: p.icon || 'sparkles', size: 16 })),
      h('span', { className: 'hs-suggest-text' }, p.children));
  }

  function Tile(p) {
    var rest = omit(p, ['icon', 'label', 'className', 'children']);
    return h('button', Object.assign({ type: 'button' }, rest, { className: cx('hs-tile', p.className) }),
      h(Icon, { name: p.icon || 'file-01', size: 18 }),
      h('span', { className: 'hs-tile-label' }, p.label != null ? p.label : p.children));
  }

  function FileCard(p) {
    var rest = omit(p, ['icon', 'name', 'preview', 'tone', 'className']);
    return h('button', Object.assign({ type: 'button' }, rest, { className: cx('hs-file', p.className) }),
      h('span', { className: 'hs-file-tile' },
        h('span', { className: 'hs-file-sheet' },
          p.preview != null ? p.preview : h(Icon, { name: p.icon || 'file-01', size: 24, className: p.tone ? 'hs-tone-' + p.tone : null }))),
      h('span', { className: 'hs-file-name' }, p.name));
  }

  function ListRow(p) {
    var action = p.action === 'add' ? h(IconButton, { icon: 'add-01', iconSize: 18, label: 'Add ' + p.title, onClick: p.onAction })
      : p.action === 'more' ? h(IconButton, { icon: 'more-horizontal', iconSize: 18, label: 'More for ' + p.title, onClick: p.onAction })
        : p.action != null ? p.action : null;
    return h('div', { className: cx('hs-row', p.className) },
      h('span', { className: 'hs-row-media' }, p.media != null ? p.media : h(Icon, { name: p.icon || 'plug-01', size: 20 })),
      h('span', { className: 'hs-row-text' },
        h('span', { className: 'hs-row-title' }, p.title),
        p.description != null ? h('span', { className: 'hs-row-desc' }, p.description) : null),
      action);
  }

  function RatingPin(p) {
    return h('span', { className: cx('hs-pin', p.className) }, h(Icon, { name: 'star', size: 12, filled: true }), p.value);
  }

  function PlaceCard(p) {
    return h('div', { className: cx('hs-place', p.className) },
      h('span', { className: 'hs-place-thumb', style: p.image ? { backgroundImage: 'url(' + p.image + ')' } : undefined },
        p.image ? null : h(Icon, { name: p.icon || 'location-01', size: 20 })),
      h('span', { className: 'hs-place-text' },
        h('span', { className: 'hs-place-title' }, p.title),
        h('span', { className: 'hs-place-meta' },
          p.rating != null ? h('span', { className: 'hs-place-rating' }, h(Icon, { name: 'star', size: 13, filled: true }), p.rating) : null,
          p.rating != null && p.kind ? h('span', { 'aria-hidden': true }, '·') : null,
          p.kind ? h('span', null, p.kind) : null),
        h('span', { className: 'hs-place-meta' },
          p.price ? h('span', null, p.price) : null,
          p.price && p.status ? h('span', { 'aria-hidden': true }, '·') : null,
          p.status ? h('span', { className: p.open ? 'hs-place-open' : 'hs-place-closed' }, p.status) : null)));
  }

  function Timeline(p) {
    return h('ol', { className: cx('hs-timeline', p.className) },
      (p.items || []).map(function (it, i) {
        return h('li', { key: i, className: 'hs-timeline-item' },
          h('span', { className: 'hs-timeline-dot', 'aria-hidden': true }),
          h('span', { className: 'hs-timeline-label' }, it.label),
          it.meta != null ? h('span', { className: 'hs-timeline-meta' }, it.meta) : null);
      }));
  }

  function ProfileCard(p) {
    return h('div', { className: cx('hs-profile', p.className), style: { width: p.width } },
      h('div', { className: 'hs-profile-head' },
        p.avatar != null ? p.avatar : h(Avatar, { name: p.name, size: 60 }),
        h('div', { className: 'hs-profile-id' },
          h('div', { className: 'hs-profile-name' }, p.name),
          p.status != null ? h('div', { className: 'hs-profile-status' }, p.status) : null)),
      p.actions && p.actions.length ? h('div', { className: 'hs-profile-actions' },
        p.actions.map(function (a, i) {
          return h(Button, { key: i, variant: 'secondary', size: 'lg', icon: a.icon, block: true, onClick: a.onClick }, a.label);
        })) : null,
      p.children);
  }

  function Field(p) {
    return h('div', { className: cx('hs-field', p.className) },
      h('div', { className: 'hs-field-label' }, p.label),
      h('div', { className: 'hs-field-value' }, p.children));
  }

  /* ---- LoginForm: sign in or sign up with a provider or an emailed code ---- */
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var DEFAULT_PROVIDERS = [{ id: 'google', label: 'Continue with Google', icon: 'google' }, { id: 'github', label: 'Continue with GitHub', icon: 'github' }];
  function LoginForm(p) {
    var email = useControlled(p.email, p.defaultEmail || '', p.onEmailChange);
    var agreed = useControlled(p.agreed, !!p.defaultAgreed, p.onAgreedChange);
    var err = useState(null), tries = useState(0), termsErr = useState(false), termsRow = useRef(null);
    var uid = React.useId ? React.useId() : 'hs-login';
    var providers = p.providers === undefined ? DEFAULT_PROVIDERS : (p.providers || []);
    var error = p.error != null ? p.error : err[0];
    useEffect(function () {
      var el = termsRow.current;
      if (!el || !termsErr[0]) return;
      el.classList.remove('is-shaking'); void el.offsetWidth; el.classList.add('is-shaking');
    }, [termsErr[0]]);
    function needTerms() {
      if (!p.terms || agreed[0]) return false;
      termsErr[1](termsErr[0] ? termsErr[0] + 1 : 1);
      return true;
    }
    function submit(e) {
      if (e) e.preventDefault();
      if (p.busy) return;
      var v = String(email[0] || '').trim();
      var bad = !EMAIL_RE.test(v);
      if (bad) { err[1](v ? 'Enter a full email address, like name@example.com' : 'Enter your email'); tries[1](tries[0] + 1); }
      else err[1](null);
      if (needTerms() || bad) return;
      if (p.onSubmit) p.onSubmit(v);
    }
    function provider(id) {
      if (p.busy || needTerms()) return;
      if (p.onProvider) p.onProvider(id);
    }
    var termsId = uid + '-terms-msg';
    return h('div', { className: cx('hs-login', p.className), role: p.dialog ? 'dialog' : undefined, 'aria-modal': p.dialog ? true : undefined, 'aria-labelledby': uid + '-title', style: p.style },
      h('div', { className: 'hs-login-head' },
        h('h2', { id: uid + '-title', className: 'hs-login-title' }, p.title || 'Sign in or sign up'),
        p.onClose ? h(IconButton, { icon: 'cancel-01', label: 'Close', className: 'hs-login-close', onClick: p.onClose }) : null),
      p.description ? h('p', { className: 'hs-login-desc' }, p.description) : null,
      providers.length ? h('div', { className: 'hs-login-providers' },
        providers.map(function (pr) {
          return h(Button, { key: pr.id, variant: 'secondary', size: 'lg', block: true, icon: pr.icon, disabled: p.busy, onClick: function () { provider(pr.id); } }, pr.label);
        })) : null,
      providers.length ? h('div', { className: 'hs-login-or', role: 'separator' }, h('span', null, p.orLabel || 'or')) : null,
      h('form', { className: 'hs-login-form', noValidate: true, onSubmit: submit },
        h(TextField, {
          label: p.emailLabel || 'Email', type: 'email', name: 'email', autoComplete: 'email', inputMode: 'email',
          placeholder: p.placeholder || 'you@example.com', value: email[0], onChange: function (v) { email[1](v); if (err[0]) err[1](null); },
          error: error, shakeKey: tries[0] + '|' + (p.error || ''), hint: p.hint === undefined ? 'I’ll email you a code to sign in.' : p.hint,
          disabled: p.busy, className: 'hs-login-field'
        }),
        p.terms ? h('div', {
          ref: termsRow, className: 'hs-login-terms', 'data-invalid': termsErr[0] && !agreed[0] ? '' : undefined,
          onAnimationEnd: function (e) { if (e.target === e.currentTarget) e.currentTarget.classList.remove('is-shaking'); }
        },
          h(Checkbox, { name: 'terms', checked: !!agreed[0], disabled: p.busy, onChange: function (v) { agreed[1](v); if (v) termsErr[1](false); } }, p.terms),
          termsErr[0] && !agreed[0] ? h('div', { id: termsId, className: 'hs-textfield-msg', role: 'alert' }, p.termsError || 'Agree to the terms to continue') : null) : null,
        h(Button, { type: 'submit', variant: 'primary', size: 'lg', block: true, disabled: p.busy, className: 'hs-login-submit' },
          p.busy ? h(Spinner, { size: 14 }) : null, p.busy ? (p.busyLabel || 'Sending code') : (p.submitLabel || 'Continue'))),
      p.footer ? h('div', { className: 'hs-login-foot' }, p.footer) : null);
  }

  /* ---- Motion ---------------------------------------------------------- */

  /* Number pop-in: only the digits that changed re-enter. */
  function NumberPop(p) {
    var text = String(p.value == null ? '' : p.value);
    var st = useState({ text: text, old: text, n: 0, dir: 'up' });
    var s = st[0];
    if (s.text !== text) {
      var a = parseFloat(s.text.replace(/[^0-9.-]/g, '')), b = parseFloat(text.replace(/[^0-9.-]/g, ''));
      s = { text: text, old: s.text, n: s.n + 1, dir: b < a ? 'down' : 'up' };
      st[1](s);
    }
    var chars = text.split(''), off = s.old.length - chars.length, order = 0;
    return h('span', { className: cx('hs-numpop', p.className), 'data-dir': s.dir },
      h('span', { className: 'hs-sr' }, text),
      chars.map(function (c, i) {
        var changed = s.n > 0 && s.old.charAt(i + off) !== c;
        var fromEnd = chars.length - 1 - i;
        return h('span', {
          key: fromEnd + ':' + c + (changed ? ':' + s.n : ''), 'aria-hidden': true,
          className: cx('hs-numpop-char', changed && 'is-entering'), style: changed ? { '--i': order++ } : undefined
        }, c);
      }));
  }

  /* Text states swap: the old label leaves upward as the new one arrives from below; the width follows. */
  function TextSwap(p) {
    var text = String(p.children == null ? '' : p.children);
    var st = useState({ cur: text, prev: null, n: 0 });
    var s = st[0];
    if (s.cur !== text) { s = { cur: text, prev: s.cur, n: s.n + 1 }; st[1](s); }
    var ref = useRef(null), w = useState(null);
    useLayoutEffect(function () { if (ref.current) w[1](ref.current.offsetWidth); }, [s.cur]);
    return h('span', { className: cx('hs-textswap', p.className), style: w[0] != null ? { width: w[0] } : undefined },
      s.prev != null ? h('span', { key: 'o' + s.n, className: 'hs-textswap-out', 'aria-hidden': true }, s.prev) : null,
      h('span', { key: 'i' + s.n, ref: ref, className: cx('hs-textswap-in', s.n > 0 && 'is-swapping') }, s.cur));
  }

  /* Icon swap: two glyphs cross-fade in one slot with blur and scale. */
  function IconSwap(p) {
    var size = p.size == null ? 16 : p.size;
    var st = useState({ cur: p.name, prev: null, n: 0 });
    var s = st[0];
    if (s.cur !== p.name) { s = { cur: p.name, prev: s.cur, n: s.n + 1 }; st[1](s); }
    return h('span', { className: cx('hs-iconswap', p.className), style: { width: size, height: size } },
      s.prev ? h('span', { key: 'o' + s.n, className: 'hs-iconswap-out', 'aria-hidden': true }, h(Icon, { name: s.prev, size: size })) : null,
      h('span', { key: 'i' + s.n, className: cx('hs-iconswap-in', s.n > 0 && 'is-swapping') },
        h(Icon, { name: s.cur, size: size, filled: p.filled, label: p.label })));
  }

  /* Gooey plus reveal: the plus splits into its actions like droplets. */
  function GooeyPlus(p) {
    var actions = p.actions || [];
    var open = useControlled(p.open, !!p.defaultOpen, p.onOpenChange);
    return h('div', { className: cx('hs-goo', p.className), 'data-open': open[0] ? '' : undefined, style: { '--n': actions.length } },
      h('svg', { className: 'hs-goo-defs', width: 0, height: 0, 'aria-hidden': true, focusable: 'false' },
        h('defs', null, h('filter', { id: 'hs-goo-filter', x: '-20%', y: '-50%', width: '140%', height: '200%' },
          h('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 4, result: 'blur' }),
          h('feColorMatrix', { in: 'blur', mode: 'matrix', values: '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -8', result: 'goo' }),
          h('feComposite', { in: 'SourceGraphic', in2: 'goo', operator: 'atop' })))),
      h('div', { className: 'hs-goo-blobs', 'aria-hidden': true },
        actions.map(function (a, i) { return h('span', { key: i, className: 'hs-goo-blob', style: { '--i': i + 1 } }); }),
        h('span', { className: 'hs-goo-blob hs-goo-blob-main' })),
      h('div', { className: 'hs-goo-items' },
        h('button', {
          type: 'button', className: 'hs-goo-toggle', 'aria-expanded': open[0], 'aria-label': p.label || 'Add',
          onClick: function () { open[1](!open[0]); }
        }, h(Icon, { name: 'add-01', size: 18 })),
        actions.map(function (a, i) {
          return h('button', {
            key: i, type: 'button', className: 'hs-goo-action', style: { '--i': i + 1 }, 'aria-label': a.label,
            tabIndex: open[0] ? 0 : -1,
            onClick: function () { if (a.onClick) a.onClick(); if (p.closeOnSelect !== false) open[1](false); }
          }, h(Icon, { name: a.icon, size: 16 }));
        })));
  }

  /* Avatar group hover: the avatar under the pointer lifts, its neighbours follow less and less, and all spring back. */
  function AvatarGroup(p) {
    var people = p.people || [], size = p.size || 32, max = p.max || people.length;
    var hov = useState(null);
    var shown = people.slice(0, max), extra = people.length - shown.length, overlap = -Math.round(size * 0.2);
    var LIFT = [6, 3, 1], GROW = [1.12, 1.04, 1.01];
    return h('div', {
      className: cx('hs-avatars', p.className), role: 'group', 'aria-label': p.label,
      'data-hovering': hov[0] != null ? '' : undefined, onMouseLeave: function () { hov[1](null); }
    },
      shown.map(function (person, i) {
        var d = hov[0] == null ? 9 : Math.abs(hov[0] - i);
        return h('span', {
          key: i, className: 'hs-avatars-item', 'data-active': d === 0 ? '' : undefined,
          style: { '--lift': (LIFT[d] || 0) + 'px', '--grow': GROW[d] || 1, zIndex: d === 0 ? 2 : 1, marginLeft: i ? overlap : 0 },
          onMouseEnter: function () { hov[1](i); }
        },
          h(Avatar, { name: person.name, src: person.src, size: size, tone: i % 2 ? 'soft' : 'solid' }),
          h('span', { className: 'hs-avatars-name', 'aria-hidden': true }, person.name));
      }),
      extra > 0 ? h('span', {
        className: 'hs-avatars-item hs-avatars-more', style: { marginLeft: overlap, width: size, height: size, fontSize: Math.round(size * 0.36) },
        role: 'img', 'aria-label': extra + ' more'
      }, '+' + extra) : null);
  }

  /* Card stack hover: a tidy pile fans out so every card shows. */
  function CardStack(p) {
    var kids = React.Children.toArray(p.children), mid = (kids.length - 1) / 2;
    return h('div', { className: cx('hs-cardstack', p.className), style: { '--w': (p.width || 168) + 'px', '--h': (p.height || 112) + 'px' } },
      kids.map(function (k, i) {
        var off = i - mid;
        return h('div', { key: i, className: 'hs-cardstack-card', style: { '--k': off, '--a': Math.abs(off), zIndex: 10 - Math.round(Math.abs(off) * 2) } }, k);
      }));
  }

  /* Text field. Error state shake: the box shakes each time an error arrives. Input clear with dissolve: the text streaks away word by word. */
  function TextField(p) {
    var st = useControlled(p.value, p.defaultValue || '', p.onChange);
    var text = String(st[0] == null ? '' : st[0]);
    var box = useRef(null), input = useRef(null), ghost = useState(null), mounted = useRef(false);
    var auto = React.useId ? React.useId() : undefined, id = p.id || auto;
    useEffect(function () {
      var el = box.current, first = !mounted.current;
      mounted.current = true;
      if (!el || !p.error || (first && !p.shakeOnMount)) return;
      el.classList.remove('is-shaking'); void el.offsetWidth; el.classList.add('is-shaking');
    }, [p.error, p.shakeKey]);
    useEffect(function () {
      if (!ghost[0]) return;
      var n = ghost[0].n, wait = 480 + 40 * ghost[0].text.split(/\s+/).length;
      var t = setTimeout(function () { ghost[1](function (g) { return g && g.n === n ? null : g; }); }, wait);
      return function () { clearTimeout(t); };
    }, [ghost[0] && ghost[0].n]);
    function clear() {
      if (!text) return;
      ghost[1]({ text: text, n: (ghost[0] ? ghost[0].n : 0) + 1 });
      st[1]('');
      if (p.onClear) p.onClear();
      if (input.current) input.current.focus();
    }
    var rest = omit(p, ['value', 'defaultValue', 'onChange', 'onClear', 'label', 'error', 'hint', 'icon', 'clearable', 'shakeKey', 'shakeOnMount', 'className', 'id']);
    var words = ghost[0] ? ghost[0].text.split(/(\s+)/) : null, wi = 0;
    return h('div', { className: cx('hs-textfield', p.className), 'data-invalid': p.error ? '' : undefined },
      p.label != null ? h('label', { className: 'hs-textfield-label', htmlFor: id }, p.label) : null,
      h('div', { ref: box, className: 'hs-textfield-box', onAnimationEnd: function (e) { if (e.target === e.currentTarget) e.currentTarget.classList.remove('is-shaking'); } },
        p.icon ? h(Icon, { name: p.icon }) : null,
        h('div', { className: 'hs-textfield-slot', 'data-clearing': ghost[0] ? '' : undefined },
          h('input', Object.assign({ type: 'text' }, rest, {
            ref: input, id: id, className: 'hs-textfield-input', value: text, 'aria-invalid': p.error ? true : undefined,
            onChange: function (e) { st[1](e.target.value); }
          })),
          words ? h('span', { key: ghost[0].n, className: 'hs-textfield-ghost', 'aria-hidden': true },
            words.map(function (w, i) { return /^\s+$/.test(w) || w === '' ? w : h('span', { key: i, style: { '--i': wi++ } }, w); })) : null),
        p.clearable ? h('button', {
          type: 'button', className: 'hs-textfield-clear', 'aria-label': 'Clear', 'data-shown': text ? '' : undefined,
          tabIndex: text ? 0 : -1, onClick: clear
        }, h(Icon, { name: 'cancel-circle', size: 16 })) : null),
      p.error ? h('div', { className: 'hs-textfield-msg', role: 'alert' }, p.error)
        : p.hint != null ? h('div', { className: 'hs-textfield-msg hs-textfield-hint' }, p.hint) : null);
  }

  /* Skeleton loader and reveal: placeholders pulse, then cross-fade into the loaded content. */
  function Skeleton(p) {
    return h('span', {
      className: cx('hs-skeleton', p.circle && 'hs-skeleton-circle', p.className), 'aria-hidden': true,
      style: Object.assign({ width: p.width, height: p.height, borderRadius: p.radius }, p.style)
    });
  }
  function SkeletonReveal(p) {
    return h('div', { className: cx('hs-reveal', p.className), 'data-loading': p.loading ? '' : undefined, 'aria-busy': p.loading ? true : undefined },
      h('div', { className: 'hs-reveal-skeleton', 'aria-hidden': true }, p.skeleton),
      h('div', { className: 'hs-reveal-content' }, p.children));
  }

  /* Text reveal: stacked lines (or words) rise in, blurred and staggered. Give it a new key to replay. */
  function TextReveal(p) {
    var kids;
    if (p.by === 'word' && typeof p.children === 'string') {
      var n = 0;
      kids = p.children.split(/(\s+)/).map(function (w, i) {
        return /^\s*$/.test(w) ? w : h('span', { key: i, className: 'hs-textreveal-item', style: { '--i': n++ } }, w);
      });
    } else {
      kids = React.Children.toArray(p.children).map(function (c, i) {
        return h('div', { key: i, className: 'hs-textreveal-item', style: { '--i': i } }, c);
      });
    }
    return h(p.as || 'div', { className: cx('hs-textreveal', p.by === 'word' && 'hs-textreveal-words', p.className) }, kids);
  }

  /* Shimmer text: a highlight sweeps across muted text on a loop. */
  function ShimmerText(p) {
    return h('span', { className: cx('hs-shimmer', p.className) }, p.children);
  }

  /* Organic shimmer: light rolls through the letters as an uneven wave, not a ruled band. */
  function OrganicShimmer(p) {
    var text = String(p.children == null ? '' : p.children);
    return h('span', { className: cx('hs-organic', p.className) },
      h('span', { className: 'hs-sr' }, text),
      text.split('').map(function (c, i) {
        var j = ((i * 7919 + 13) % 17) / 17;
        return h('span', { key: i, 'aria-hidden': true, style: { '--i': i, '--j': j } }, c);
      }));
  }

  /* Dropdown menu morph: the trigger grows into the menu it opens. */
  function MorphMenu(p) {
    var open = useControlled(p.open, !!p.defaultOpen, p.onOpenChange);
    var root = useRef(null), trig = useRef(null), panel = useRef(null), size = useState(null);
    useLayoutEffect(function () {
      var t = trig.current, m = panel.current;
      if (t && m) size[1]({ tw: t.offsetWidth, th: t.offsetHeight, mw: m.offsetWidth, mh: m.offsetHeight });
    }, [p.label, p.children, p.width]);
    useEffect(function () {
      if (!open[0]) return;
      function down(e) { if (root.current && !root.current.contains(e.target)) open[1](false); }
      function key(e) { if (e.key === 'Escape') { open[1](false); if (trig.current) trig.current.focus(); } }
      document.addEventListener('mousedown', down);
      document.addEventListener('keydown', key);
      return function () { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
    }, [open[0]]);
    var s = size[0];
    return h('div', {
      ref: root, className: cx('hs-morph', p.className), 'data-open': open[0] ? '' : undefined,
      style: s ? { width: s.tw, height: s.th } : undefined
    },
      h('div', { className: 'hs-morph-surface', style: s ? { width: open[0] ? s.mw : s.tw, height: open[0] ? s.mh : s.th } : undefined },
        h('button', {
          ref: trig, type: 'button', className: 'hs-morph-trigger', 'aria-haspopup': 'menu', 'aria-expanded': open[0],
          tabIndex: open[0] ? -1 : 0, onClick: function () { open[1](!open[0]); }
        },
          p.icon ? h(Icon, { name: p.icon }) : null,
          h('span', null, p.label),
          h(Icon, { name: 'arrow-down-01', size: 14 })),
        h('div', {
          ref: panel, className: 'hs-morph-panel', role: 'menu', 'aria-label': typeof p.label === 'string' ? p.label : undefined,
          style: { width: p.width || 220 }, inert: !(open[0]),
          onClick: function (e) { if (e.target.closest && e.target.closest('[role="menuitem"]')) open[1](false); }
        }, p.children)));
  }

  /* Toast open / close: rises in with fade and blur, leaves faster than it came. */
  function Toast(p) {
    var st = useState(p.open ? 'open' : 'gone');
    useEffect(function () {
      if (p.open) st[1]('open');
      else st[1](function (v) { return v === 'open' ? 'closing' : v; });
    }, [p.open]);
    useEffect(function () {
      if (!p.open || !p.duration || !p.onClose) return;
      var t = setTimeout(p.onClose, p.duration);
      return function () { clearTimeout(t); };
    }, [p.open, p.duration]);
    if (st[0] === 'gone') return null;
    return h('div', {
      className: cx('hs-toast', p.className), 'data-state': st[0], role: 'status', 'aria-live': 'polite',
      onAnimationEnd: function (e) { if (e.target === e.currentTarget && st[0] === 'closing') st[1]('gone'); }
    },
      p.icon ? h(Icon, { name: p.icon }) : null,
      h('span', { className: 'hs-toast-text' }, p.children),
      p.action ? h('button', { type: 'button', className: 'hs-toast-action', onClick: p.action.onClick }, p.action.label) : null);
  }

  /* Like button: the heart fills with a pop and a burst. */
  function LikeButton(p) {
    var liked = useControlled(p.liked, !!p.defaultLiked, p.onChange);
    var n = useState(0);
    var rays = [0, 1, 2, 3, 4, 5, 6, 7];
    return h('button', {
      type: 'button', className: cx('hs-like', p.className), 'aria-pressed': !!liked[0], 'aria-label': p.label || 'Like',
      onClick: function () { if (!liked[0]) n[1](n[0] + 1); liked[1](!liked[0]); }
    },
      h('span', { className: cx('hs-like-heart', liked[0] && n[0] > 0 && 'is-popping'), key: n[0] },
        h(Icon, { name: 'favourite', size: p.size || 18, filled: !!liked[0] }),
        liked[0] && n[0] > 0 ? h('span', { className: 'hs-like-burst', 'aria-hidden': true },
          rays.map(function (i) { return h('i', { key: i, style: { '--a': (i * 45 + 22) + 'deg', '--d': i % 2 ? '13px' : '10px' } }); })) : null),
      p.count != null ? h(NumberPop, { value: p.count }) : null);
  }

  /* Learn more hover: the chevron grows a stem and becomes an arrow. */
  function LearnMore(p) {
    var rest = omit(p, ['children', 'className']);
    return h(p.href ? 'a' : 'button', Object.assign(p.href ? {} : { type: 'button' }, rest, { className: cx('hs-learn', p.className) }),
      h('span', { className: 'hs-learn-text' }, p.children != null ? p.children : 'Learn more'),
      h('svg', { className: 'hs-learn-arrow', width: 16, height: 14, viewBox: '0 0 16 14', fill: 'none', 'aria-hidden': true },
        h('path', { className: 'hs-learn-stem', d: 'M13 7H3.5', pathLength: 1 }),
        h('path', { className: 'hs-learn-head', d: 'M5.5 3 9.5 7l-4 4' })));
  }

  /* Checkbox check: the box fills, then the mark strokes in. */
  function Checkbox(p) {
    var st = useControlled(p.checked, !!p.defaultChecked, p.onChange);
    return h('label', { className: cx('hs-check', p.disabled && 'is-disabled', p.className) },
      h('input', {
        type: 'checkbox', className: 'hs-check-input', checked: !!st[0], disabled: p.disabled, name: p.name,
        onChange: function (e) { st[1](e.target.checked); }
      }),
      h('span', { className: 'hs-check-box', 'aria-hidden': true },
        h('svg', { width: 12, height: 12, viewBox: '0 0 12 12', fill: 'none' },
          h('path', { className: 'hs-check-mark', d: 'M2.6 6.3 5 8.6l4.5-5.1', pathLength: 1 }))),
      p.children != null ? h('span', { className: 'hs-check-label' }, p.children) : null);
  }

  /* ---- Gradient: a seed in, the same soft gradient out, every time ---- */

  function hashSeed(seed) {
    var str = String(seed == null ? '' : seed), x = 2166136261;
    for (var i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 16777619); }
    x ^= x >>> 15; x = Math.imul(x, 2246822507); x ^= x >>> 13; x = Math.imul(x, 3266489909); x ^= x >>> 16;
    return x >>> 0;
  }
  function seededRandom(a) {
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function oklchHex(L, C, H) {
    var r = H * Math.PI / 180, a = C * Math.cos(r), b = C * Math.sin(r);
    var l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
    var m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
    var s = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3);
    var rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s];
    return '#' + rgb.map(function (v) {
      v = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
      v = Math.round(Math.min(1, Math.max(0, v)) * 255);
      return (v < 16 ? '0' : '') + v.toString(16);
    }).join('');
  }
  /* Four neighbouring hues, light and low in chroma so `ink` always reads on them; three anchor points spread around the centre. */
  function gradientSpec(seed) {
    var rnd = seededRandom(hashSeed(seed));
    var hue = rnd() * 360, step = (40 + rnd() * 50) * (rnd() < 0.5 ? -1 : 1), turn = rnd() * 360;
    var colors = [0, 1, 2, 0.5].map(function (k) {
      var H = (((hue + step * k) % 360) + 360) % 360;
      var lift = Math.max(0, 1 - Math.abs(H - 100) / 55) * 0.07;   // yellows and limes go muddy unless they are lighter
      return oklchHex(0.82 + rnd() * 0.08 + lift, 0.075 + rnd() * 0.055, H);
    });
    var points = [0, 1, 2].map(function (i) {
      var t = (turn + i * 120 + (rnd() - 0.5) * 50) * Math.PI / 180, d = 28 + rnd() * 30;
      return [Math.round(50 + Math.cos(t) * d), Math.round(50 + Math.sin(t) * d)];
    });
    return { colors: colors, points: points, angle: Math.round(rnd() * 360) };
  }
  function gradientCss(seed, variant) {
    var g = gradientSpec(seed), c = g.colors;
    if (variant === 'linear') return 'linear-gradient(' + g.angle + 'deg, ' + c[0] + ', ' + c[1] + ' 55%, ' + c[2] + ')';
    return g.points.map(function (pt, i) {
      return 'radial-gradient(at ' + pt[0] + '% ' + pt[1] + '%, ' + c[i] + ' 0%, ' + c[i] + '00 62%)';
    }).join(', ') + ', linear-gradient(' + g.angle + 'deg, ' + c[3] + ', ' + c[1] + ')';
  }
  function Gradient(p) {
    var rest = omit(p, ['seed', 'variant', 'width', 'height', 'radius', 'circle', 'label', 'className', 'style', 'children']);
    return h('div', Object.assign({}, rest, {
      className: cx('hs-gradient', p.circle && 'hs-gradient-circle', p.className),
      role: p.label ? 'img' : undefined, 'aria-label': p.label,
      'aria-hidden': p.label || p.children != null ? undefined : true,
      style: Object.assign({ width: p.width, height: p.height, borderRadius: p.radius, backgroundImage: gradientCss(p.seed, p.variant) }, p.style)
    }), p.children);
  }
  Gradient.css = gradientCss;
  Gradient.colors = function (seed) { return gradientSpec(seed).colors.slice(); };

  /* ---- Example: a live example and its code files behind tabs ---- */

  /* Syntax highlighting: one small tokenizer for every code surface (JS, TS, JSX, CSS, HTML, JSON, shell). */
  var CODE_TOKEN = new RegExp([
    '(\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*|<\\x21--[\\s\\S]*?-->|(?:^|(?<=\\s))#(?![0-9a-fA-F]{3,8}\\b)[^\\n]*)',                // 1 comment
    '("(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'|`(?:\\\\.|[^`\\\\])*`)',                                          // 2 string
    '(<\\/?)([A-Za-z][\\w.:-]*)',                                                                                       // 3,4 tag
    '\\b(import|export|from|as|default|const|let|var|function|return|if|else|for|of|in|while|do|switch|case|break|continue|class|extends|new|this|typeof|instanceof|type|interface|enum|async|await|yield|try|catch|finally|throw|delete|void|true|false|null|undefined|npm|npx|pnpm|yarn|bun)\\b|(@[a-z-]+)', // 5,6 keyword
    '(#[0-9a-fA-F]{3,8}\\b|\\b\\d+(?:\\.\\d+)?(?:px|rem|em|ms|s|deg|vh|vw|fr|%)?)',                                    // 7 number
    '((?:^|(?<=[\\s,>+~]))[.#][A-Za-z_][\\w-]*(?=[^;{}\\n]*\\{))',                                                         // 8 selector
    '((?:(?<=[{,;(]\\s*)|(?<=^\\s*))--?[A-Za-z_$][\\w$-]*(?=\\s*:)|(?:(?<=[{,;(]\\s*)|(?<=^\\s*))[A-Za-z_$][\\w$-]*(?=\\??\\s*:(?!:)))', // 9 property / key
    '([A-Za-z_][\\w-]*(?==[{"\']))',                                                                                      // 10 attribute
    '([A-Za-z_$][\\w$]*(?=\\s*\\())',                                                                                     // 11 function
    '\\b([A-Z][A-Za-z0-9_]*)\\b'                                                                                         // 12 type
  ].join('|'), 'gm');
  var TOKEN_CLASS = { 1: 'comment', 2: 'string', 5: 'keyword', 6: 'keyword', 7: 'number', 8: 'tag', 9: 'attr', 10: 'attr', 11: 'function', 12: 'type' };
  function tintCode(code) {
    code = code == null ? '' : String(code);
    var out = [], last = 0, m, i = 0;
    CODE_TOKEN.lastIndex = 0;
    while ((m = CODE_TOKEN.exec(code))) {
      if (!m[0]) { CODE_TOKEN.lastIndex++; continue; }
      if (m.index > last) out.push(code.slice(last, m.index));
      if (m[3]) {
        out.push(h('span', { key: i++, className: 'hs-tok-punct' }, m[3]));
        out.push(h('span', { key: i++, className: 'hs-tok-tag' }, m[4]));
      } else {
        var g = 1; while (g < 13 && m[g] === undefined) g++;
        out.push(h('span', { key: i++, className: 'hs-tok-' + (TOKEN_CLASS[g] || 'plain') }, m[0]));
      }
      last = m.index + m[0].length;
    }
    if (last < code.length) out.push(code.slice(last));
    return out;
  }
  function textOf(children) {
    var t = '';
    React.Children.forEach(children, function (c) { if (typeof c === 'string' || typeof c === 'number') t += c; else t = null; });
    return t;
  }
  function CodeBlock(p) {
    var code = p.code != null ? String(p.code) : textOf(p.children);
    var copied = useState(false);
    return h('div', { className: cx('hs-codeblock', p.className) },
      p.title || p.copy !== false ? h('div', { className: 'hs-codeblock-bar' },
        h('span', { className: 'hs-codeblock-title' }, p.title || p.language || ''),
        p.copy !== false && code != null ? h(IconButton, { label: copied[0] ? 'Copied' : 'Copy code', className: 'hs-codeblock-copy',
          onClick: function () { copyText(code).then(function () { copied[1](true); setTimeout(function () { copied[1](false); }, 1600); }, function () {}); }
        }, h(IconSwap, { name: copied[0] ? 'tick-02' : 'copy-01' })) : null) : null,
      h('pre', { className: 'hs-codeblock-pre', tabIndex: 0, 'aria-label': p.title || 'Code' },
        h('code', null, code == null ? p.children : p.plain ? code : tintCode(code))));
  }
  function copyText(text) {
    function viaSelection() {
      return new Promise(function (resolve, reject) {
        try {
          var ta = document.createElement('textarea');
          ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select();
          var ok = document.execCommand('copy');
          document.body.removeChild(ta);
          if (ok) resolve(); else reject(new Error('copy was refused'));
        } catch (e) { reject(e); }
      });
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).catch(viaSelection);
    } catch (e) { /* fall through */ }
    return viaSelection();
  }
  function ComponentPreview(p) {
    var files = (p.files || []).map(function (f) { return Object.assign({}, f, { code: f.code == null ? '' : String(f.code) }); });
    var tabs = [{ id: 'preview', label: p.previewLabel || 'Preview' }].concat(files.map(function (f) { return { id: f.name, label: f.name }; }));
    var st = useControlled(p.value, p.defaultValue || 'preview', p.onChange);
    var active = tabs.some(function (t) { return t.id === st[0]; }) ? st[0] : 'preview';
    var file = files.filter(function (f) { return f.name === active; })[0];
    var list = useRef(null), body = useRef(null), from = useRef(null), pill = useState(null), copied = useState(false);
    var uid = React.useId ? React.useId() : 'hs-example';
    useLayoutEffect(function () {
      var el = list.current && list.current.querySelector('[aria-selected="true"]');
      if (el) pill[1]({ left: el.offsetLeft, width: el.offsetWidth });
    }, [active, files.length, p.previewLabel]);
    useLayoutEffect(function () {   // ease the frame from the old panel's height to the new one's
      var el = body.current, start = from.current;
      from.current = null;
      if (!el || start == null) return;
      el.style.height = 'auto';
      var end = el.offsetHeight;
      if (start === end) { el.style.height = ''; return; }
      el.style.height = start + 'px'; void el.offsetHeight; el.style.height = end + 'px';
    }, [active]);
    useEffect(function () {
      if (!copied[0]) return;
      var t = setTimeout(function () { copied[1](false); }, 1600);
      return function () { clearTimeout(t); };
    }, [copied[0]]);
    function select(id) {
      if (id === active) return;
      if (body.current) from.current = body.current.offsetHeight;
      copied[1](false);
      st[1](id);
    }
    function onKey(e) {
      var i = 0, n;
      tabs.forEach(function (t, k) { if (t.id === active) i = k; });
      if (e.key === 'ArrowRight') n = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') n = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') n = 0;
      else if (e.key === 'End') n = tabs.length - 1;
      else return;
      e.preventDefault();
      select(tabs[n].id);
      var btns = list.current ? list.current.querySelectorAll('[role="tab"]') : [];
      if (btns[n]) btns[n].focus();
    }
    return h('div', { className: cx('hs-example', p.className), style: p.style },
      h('div', { className: 'hs-example-bar' },
        h('div', { ref: list, className: 'hs-example-tabs', role: 'tablist', 'aria-label': p.label || 'Example and code', onKeyDown: onKey },
          pill[0] ? h('span', { className: 'hs-example-pill', 'aria-hidden': true, style: { width: pill[0].width, transform: 'translateX(' + pill[0].left + 'px)' } }) : null,
          tabs.map(function (t, k) {
            var on = t.id === active;
            return h('button', {
              key: t.id, type: 'button', role: 'tab', id: uid + '-tab-' + k, 'aria-selected': on, 'aria-controls': uid + '-panel',
              tabIndex: on ? 0 : -1, className: 'hs-example-tab', onClick: function () { select(t.id); }
            }, t.label);
          })),
        file ? h(IconButton, {
          label: copied[0] ? 'Copied' : 'Copy ' + file.name, className: 'hs-example-copy',
          onClick: function () { copyText(file.code).then(function () { copied[1](true); }, function () {}); }
        }, h(IconSwap, { name: copied[0] ? 'tick-02' : 'copy-01' })) : null),
      h('div', {
        ref: body, className: 'hs-example-body',
        onTransitionEnd: function (e) { if (e.target === e.currentTarget && e.propertyName === 'height') e.currentTarget.style.height = ''; }
      },
        h('div', {
          className: 'hs-example-stage', role: 'tabpanel', id: file ? undefined : uid + '-panel', 'aria-label': p.previewLabel || 'Preview',
          hidden: !!file, style: { minHeight: p.minHeight }
        }, p.children),
        file ? h('pre', {
          key: file.name, className: 'hs-example-code', role: 'tabpanel', id: uid + '-panel', 'aria-label': file.name, tabIndex: 0,
          style: { maxHeight: p.maxHeight }
        }, h('code', null, p.plain ? file.code : tintCode(file.code))) : null));
  }

  /* ---- AppExample: a running app and its source tree ---- */

  function fileTree(files) {
    var root = { dirs: {}, files: [] };
    files.forEach(function (f, i) {
      var parts = String(f.path).split('/').filter(Boolean), node = root;
      parts.slice(0, -1).forEach(function (d) { node = node.dirs[d] || (node.dirs[d] = { dirs: {}, files: [] }); });
      node.files.push({ name: parts[parts.length - 1] || f.path, index: i });
    });
    return root;
  }
  var FILE_KINDS = {
    tsx: ['TSX', '#2f74c0'], ts: ['TS', '#2f74c0'], jsx: ['JSX', '#a37a00'], js: ['JS', '#a37a00'], mjs: ['JS', '#a37a00'],
    json: ['{ }', '#a37a00'], css: ['CSS', '#7a3fd0'], html: ['</>', '#c8501e'], svg: ['SVG', '#2f8a4c'], md: ['MD', '#686868'],
    sh: ['$_', '#2f8a4c'], yml: ['YML', '#b3365f'], yaml: ['YML', '#b3365f'], toml: ['TML', '#686868'], py: ['PY', '#2f74c0']
  };
  function FileIcon(p) {
    var ext = String(p.name || '').split('.').pop().toLowerCase(), kind = FILE_KINDS[ext];
    if (!kind || String(p.name).indexOf('.') < 0) return h(Icon, { name: 'file-01', size: 16, className: 'hs-fileicon-plain' });
    return h('svg', { className: 'hs-fileicon', width: 22, height: 16, viewBox: '0 0 22 16', 'aria-hidden': true, focusable: 'false' },
      h('rect', { width: 22, height: 16, rx: 4, fill: kind[1], opacity: 0.13 }),
      h('text', { x: 11, y: 11.4, textAnchor: 'middle', fill: kind[1], fontSize: 7.5, fontWeight: 700, fontFamily: 'var(--font-mono)', letterSpacing: '-0.02em' }, kind[0]));
  }
  function AppExample(p) {
    var files = (p.files || []).map(function (f) { return Object.assign({}, f, { code: f.code == null ? '' : String(f.code) }); });
    var tab = useControlled(p.value, p.defaultValue || 'app', p.onChange);
    var first = 0;
    files.forEach(function (f, i) { if (f.path === p.defaultFile) first = i; });
    var sel = useState(first), closed = useState({}), copied = useState(false);
    var file = files[Math.min(sel[0], files.length - 1)];
    var uid = React.useId ? React.useId() : 'hs-appex';
    useEffect(function () {
      if (!copied[0]) return;
      var t = setTimeout(function () { copied[1](false); }, 1600);
      return function () { clearTimeout(t); };
    }, [copied[0]]);
    var source = tab[0] === 'source';
    function tabBtn(id, label) {
      var on = tab[0] === id;
      return h('button', { type: 'button', role: 'tab', id: uid + '-' + id, 'aria-selected': on, 'aria-controls': uid + '-panel', tabIndex: on ? 0 : -1,
        className: 'hs-example-tab hs-appex-tab', onClick: function () { tab[1](id); },
        onKeyDown: function (e) {
          if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault(); tab[1](on ? (id === 'app' ? 'source' : 'app') : id);
          var other = e.currentTarget.parentNode.querySelector('[role="tab"]:not([id="' + e.currentTarget.id + '"])');
          if (other) other.focus();
        } }, label);
    }
    function level(node, prefix, depth) {
      var pad = { paddingLeft: 8 + depth * 14 };
      return h('ul', { className: 'hs-appex-list', role: depth ? 'group' : undefined },
        Object.keys(node.dirs).sort().map(function (d) {
          var key = prefix + d + '/', open = !closed[0][key];
          return h('li', { key: key },
            h('button', { type: 'button', className: 'hs-appex-row', style: pad, 'aria-expanded': open,
              onClick: function () { var c = Object.assign({}, closed[0]); c[key] = open; closed[1](c); } },
              h(Icon, { name: 'arrow-right-01', size: 12, className: 'hs-appex-caret' }),
              h(Icon, { name: open ? 'folder-open' : 'folder-01', size: 16 }), h('span', { className: 'hs-appex-name' }, d)),
            open ? level(node.dirs[d], key, depth + 1) : null);
        }),
        node.files.slice().sort(function (a, b) { return a.name < b.name ? -1 : 1; }).map(function (f) {
          var on = file && files[f.index] === file;
          return h('li', { key: f.index },
            h('button', { type: 'button', className: 'hs-appex-row hs-appex-file', style: { paddingLeft: pad.paddingLeft + 18 }, 'aria-current': on ? 'true' : undefined,
              onClick: function () { copied[1](false); sel[1](f.index); } },
              h(FileIcon, { name: f.name }), h('span', { className: 'hs-appex-name' }, f.name)));
        }));
    }
    return h('div', { className: cx('hs-example hs-appex', p.className), style: Object.assign({ '--hs-appex-h': (p.height || 420) + 'px' }, p.style) },
      h('div', { className: 'hs-example-bar' },
        h('div', { className: 'hs-example-tabs', role: 'tablist', 'aria-label': p.label || 'App and source' },
          tabBtn('app', p.appLabel || 'App'), tabBtn('source', p.sourceLabel || 'Source')),
        p.title != null ? h('span', { className: 'hs-appex-title' }, p.title) : null),
      h('div', { className: 'hs-appex-app', role: 'tabpanel', id: source ? undefined : uid + '-panel', 'aria-labelledby': uid + '-app', hidden: source }, p.children),
      source ? h('div', { className: 'hs-appex-source', role: 'tabpanel', id: uid + '-panel', 'aria-labelledby': uid + '-source' },
        h('nav', { className: 'hs-appex-tree', 'aria-label': 'Files' }, level(fileTree(files), '', 0)),
        file ? h('div', { className: 'hs-appex-view' },
          h('div', { className: 'hs-appex-path' }, h('span', { className: 'hs-appex-crumb' }, h(FileIcon, { name: file.path }), h('span', { className: 'hs-appex-name' }, file.path)),
            h(IconButton, { label: copied[0] ? 'Copied' : 'Copy ' + file.path, onClick: function () { copyText(file.code).then(function () { copied[1](true); }, function () {}); } },
              h(IconSwap, { name: copied[0] ? 'tick-02' : 'copy-01' }))),
          h('pre', { key: file.path, className: 'hs-example-code hs-appex-code', tabIndex: 0, 'aria-label': file.path },
            h('code', null, p.plain ? file.code : tintCode(file.code)))) : null) : null);
  }

  /* ---- Showcase: a window of examples, grouped by tabs, each with Code and Preview ---- */

  function Showcase(p) {
    var items = p.items || [];
    var tab = useControlled(p.value, p.defaultValue || (items[0] && items[0].value), p.onChange);
    var item = items.filter(function (it) { return it.value === tab[0]; })[0] || items[0];
    var view = useState(p.defaultView || 'preview'), page = useState(0);
    var examples = (item && item.examples) || [];
    var n = Math.min(page[0], Math.max(examples.length - 1, 0)), ex = examples[n] || {};
    var code = ex.code == null ? '' : String(ex.code);
    var showCode = view[0] === 'code' || ex.preview == null;
    return h('div', { className: cx('hs-showcase', p.className), style: p.style },
      items.length > 1 ? h(Tabs, { label: p.label || 'Examples', value: item.value, className: 'hs-showcase-tabs',
        items: items.map(function (it) { return { value: it.value, label: it.label }; }),
        onChange: function (v) { page[1](0); tab[1](v); } }) : null,
      h('div', { className: 'hs-showcase-window', style: { '--hs-showcase-h': (p.height || 360) + 'px' } },
        h('div', { className: 'hs-showcase-bar' },
          h('span', { className: 'hs-showcase-dots', 'aria-hidden': true }, h('i'), h('i'), h('i')),
          h('span', { className: 'hs-showcase-file' }, h(TextSwap, null, ex.file || '')),
          h(SegmentedControl, { label: 'View', value: showCode ? 'code' : 'preview', onChange: view[1],
            options: [{ value: 'code', label: 'Code' }, { value: 'preview', label: 'Preview' }] })),
        showCode
          ? h('pre', { key: 'c' + item.value + n, className: 'hs-example-code hs-showcase-code', tabIndex: 0, 'aria-label': ex.file }, h('code', null, p.plain ? code : tintCode(code)))
          : h('div', { key: 'p' + item.value + n, className: 'hs-showcase-stage' }, ex.preview)),
      examples.length > 1 ? h('div', { className: 'hs-showcase-pager', role: 'group', 'aria-label': 'Example' },
        examples.map(function (e, i) {
          return h('button', { key: i, type: 'button', className: 'hs-showcase-page', 'aria-current': i === n ? 'true' : undefined,
            'aria-label': 'Example ' + (i + 1) + (e.file ? ': ' + e.file : ''), onClick: function () { page[1](i); } });
        })) : null);
  }

  /* ---- AskAI: a button that opens an assistant in a floating panel ---- */

  function AskAI(p) {
    var open = useControlled(p.open, !!p.defaultOpen, p.onOpenChange);
    var root = useRef(null), was = useRef(open[0]);
    var uid = React.useId ? React.useId() : 'hs-askai';
    var label = p.label || 'Ask AI', suggestions = p.suggestions || [];
    function shut() {
      var el = root.current, btn = el && el.querySelector('.hs-askai-trigger');
      if (el && btn && el.contains(document.activeElement)) btn.focus();
      open[1](false);
    }
    useEffect(function () {
      if (open[0] && !was.current && root.current) {   // opened by the person: put the caret in the field
        var field = root.current.querySelector('.hs-askai-panel textarea, .hs-askai-panel input');
        if (field) field.focus();
      }
      was.current = open[0];
      if (!open[0]) return;
      function key(e) { if (e.key === 'Escape') shut(); }
      document.addEventListener('keydown', key);
      return function () { document.removeEventListener('keydown', key); };
    }, [open[0]]);
    useEffect(function () {   // keep the newest message in view
      var el = root.current && root.current.querySelector('.hs-askai-body');
      if (el && open[0]) el.scrollTop = el.scrollHeight;
    });
    var empty = p.children == null || (Array.isArray(p.children) && !p.children.filter(Boolean).length);
    return h('div', { ref: root, className: cx('hs-askai', 'hs-askai-' + (p.position || 'fixed'), p.className), 'data-open': open[0] ? '' : undefined, style: p.style },
      h('div', { className: 'hs-askai-panel', id: uid, role: 'dialog', 'aria-label': p.title || label, inert: !(open[0]) },
        h('div', { className: 'hs-askai-head' },
          h('span', { className: 'hs-askai-title' }, h(Icon, { name: 'sparkles', size: 16 }), p.title || label),
          h(IconButton, { icon: 'cancel-01', label: 'Close', size: 'sm', onClick: shut })),
        h('div', { className: 'hs-askai-body' },
          empty ? h('div', { className: 'hs-askai-empty' },
            h('p', { className: 'hs-askai-greeting' }, p.greeting || 'How can I help?'),
            suggestions.length ? h('div', { className: 'hs-askai-suggestions' }, suggestions.map(function (t, i) {
              return h('button', { key: i, type: 'button', className: 'hs-askai-suggestion', onClick: function () { if (p.onSubmit) p.onSubmit(t); } }, t);
            })) : null) : p.children),
        h('div', { className: 'hs-askai-foot' },
          h(Composer, { layout: 'inline', voice: false, mic: false, busy: p.busy, onStop: p.onStop, placeholder: p.placeholder || 'Ask a question', onSubmit: p.onSubmit }))),
      h('button', { type: 'button', className: 'hs-askai-trigger', 'aria-expanded': open[0], 'aria-controls': uid,
        onClick: function () { if (open[0]) shut(); else open[1](true); } },
        h(IconSwap, { name: open[0] ? 'cancel-01' : 'sparkles' }), h('span', null, open[0] ? 'Close' : label)));
  }

  /* ---- AppIcon and AppGrid: the apps on a home screen ---- */

  function AppIcon(p) {
    var size = p.size || 64;
    var style = Object.assign({ width: size, height: size, borderRadius: Math.round(size * 0.225) }, p.style);
    if (p.src) return h('img', { className: cx('hs-appicon', p.className), src: p.src, alt: '', style: style, draggable: false });
    return h(Gradient, { seed: p.seed != null ? p.seed : p.name, className: cx('hs-appicon', p.className), style: style, 'aria-hidden': true },
      p.icon ? h(Icon, { name: p.icon, size: Math.round(size * 0.5) }) : h('span', { className: 'hs-appicon-letter', style: { fontSize: Math.round(size * 0.42) } }, String(p.name || '?').charAt(0).toUpperCase()));
  }
  function AppGrid(p) {
    var apps = p.apps || [];
    var view = useControlled(p.view, p.defaultView || 'grid', p.onViewChange);
    var q = useState(''), sel = useState(null);
    var needle = q[0].trim().toLowerCase();
    var shown = apps.filter(function (a) { return !needle || String(a.name).toLowerCase().indexOf(needle) >= 0; });
    function open(a) { if (a.onOpen) a.onOpen(a); if (p.onOpen) p.onOpen(a); }
    function onKey(e) {
      var k = e.key;
      if (k !== 'ArrowRight' && k !== 'ArrowLeft' && k !== 'ArrowDown' && k !== 'ArrowUp' && k !== 'Home' && k !== 'End') return;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      var btns = Array.prototype.slice.call(e.currentTarget.querySelectorAll('.hs-appgrid-app')), i = btns.indexOf(document.activeElement);
      if (i < 0) return;
      var cols = 1;
      if (view[0] === 'grid') { var top = btns[0].offsetTop; cols = btns.filter(function (b) { return b.offsetTop === top; }).length; }
      var n = k === 'ArrowRight' ? i + 1 : k === 'ArrowLeft' ? i - 1 : k === 'ArrowDown' ? i + cols : k === 'ArrowUp' ? i - cols : k === 'Home' ? 0 : btns.length - 1;
      if (n < 0 || n >= btns.length) return;
      e.preventDefault(); btns[n].focus();
    }
    return h('section', { className: cx('hs-appgrid', 'hs-appgrid-as-' + view[0], p.className), style: p.style, 'aria-label': typeof p.title === 'string' ? p.title : 'Apps' },
      h('header', { className: 'hs-appgrid-bar' },
        h('h2', { className: 'hs-appgrid-title' }, p.title || 'Apps'),
        h('div', { className: 'hs-appgrid-tools' },
          h('div', { className: 'hs-appgrid-views', role: 'group', 'aria-label': 'View' },
            h(IconButton, { icon: 'grid-view', label: 'Icons', pressed: view[0] === 'grid', variant: view[0] === 'grid' ? 'tinted' : 'ghost', onClick: function () { view[1]('grid'); } }),
            h(IconButton, { icon: 'left-to-right-list-bullet', label: 'List', pressed: view[0] === 'list', variant: view[0] === 'list' ? 'tinted' : 'ghost', onClick: function () { view[1]('list'); } })),
          p.search === false ? null : h(SearchField, { className: 'hs-appgrid-search', placeholder: 'Search', 'aria-label': 'Search apps', value: q[0], onChange: function (e) { q[1](e.target.value); } }),
          p.actions)),
      shown.length ? h('ul', { className: 'hs-appgrid-list', onKeyDown: onKey }, shown.map(function (a, i) {
        var on = sel[0] === a.name;
        return h('li', { key: a.name + i },
          h('button', { type: 'button', className: 'hs-appgrid-app', 'aria-pressed': on, title: view[0] === 'grid' ? a.name : undefined,
            onClick: function () { sel[1](a.name); if (p.openOn === 'click') open(a); },
            onDoubleClick: function () { if (p.openOn !== 'click') open(a); },
            onKeyDown: function (e) { if (e.key === 'Enter') { e.preventDefault(); sel[1](a.name); open(a); } } },
            h(AppIcon, { name: a.name, icon: a.icon, seed: a.seed, src: a.src, size: view[0] === 'grid' ? (p.iconSize || 64) : 32 }),
            h('span', { className: 'hs-appgrid-name' }, a.name),
            view[0] === 'list' && a.description ? h('span', { className: 'hs-appgrid-desc' }, a.description) : null));
      })) : h('p', { className: 'hs-appgrid-empty', role: 'status' }, needle ? 'No apps match \u201c' + q[0].trim() + '\u201d' : (p.empty || 'No apps yet')));
  }

  /* ---- NavBar and Hero: the top of a page outside the app ---- */

  /* NavBar: name left, links centred (a link with `items` opens a glass panel), actions right; a full-screen sheet when narrow. */
  function NavBar(p) {
    var links = p.links || [];
    var open = useState(false), menu = useState(null), acc = useState(null), compact = useState(false), finding = useState(false), away = useState(false), pillMenu = useState(false);
    var root = useRef(null), closeT = useRef(0), linksW = useRef(0), pillRef = useRef(null);
    var search = p.search, pill = p.pill;
    useEffect(function () {   // the pill shows once the bar itself has scrolled out of view
      var el = root.current; if (!pill || !el || typeof IntersectionObserver === 'undefined') return;
      var io = new IntersectionObserver(function (en) { away[1](!en[0].isIntersecting); if (en[0].isIntersecting) pillMenu[1](false); }, { threshold: 0 });
      io.observe(el); return function () { io.disconnect(); };
    }, [!!pill]);
    useEffect(function () {
      if (!pillMenu[0]) return;
      function down(e) { if (pillRef.current && !pillRef.current.contains(e.target)) pillMenu[1](false); }
      function key(e) { if (e.key === 'Escape') { pillMenu[1](false); var t = pillRef.current && pillRef.current.querySelector('.hs-navpill-toggle'); if (t) t.focus(); } }
      document.addEventListener('mousedown', down); document.addEventListener('keydown', key);
      return function () { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
    }, [pillMenu[0]]);
    useEffect(function () {   // ⌘K or Ctrl+K opens search from anywhere on the page
      if (!search || search.shortcut === false) return;
      function k(e) { if ((e.metaKey || e.ctrlKey) && !e.altKey && shortcutKey(e) === 'k') { e.preventDefault(); open[1](false); menu[1](null); finding[1](true); } }
      document.addEventListener('keydown', k);
      return function () { document.removeEventListener('keydown', k); };
    }, [!!search, search && search.shortcut]);
    var uid = React.useId ? React.useId() : 'hs-navbar';
    useEffect(function () {   // compact by the bar's own width, so a narrow column gets the phone layout
      var el = root.current; if (!el || typeof ResizeObserver === 'undefined') return;
      function fit() {   // compact below the breakpoint, or whenever the centred links would touch the name or the actions
        var w = el.clientWidth, nav = el.querySelector('.hs-navbar-links');
        if (nav) linksW.current = nav.scrollWidth;
        var brand = el.querySelector('.hs-navbar-brand'), acts = el.querySelector('.hs-navbar-actions');
        var side = Math.max(brand ? brand.offsetWidth : 0, acts ? acts.offsetWidth : 0);
        var need = linksW.current - 32 + 2 * (side + 32 + 8);   // the links' own outer padding may meet the actions' edge
        compact[1](w < (p.breakpoint || 768) || (linksW.current > 0 && w < need));
      }
      var ro = new ResizeObserver(fit); ro.observe(el); fit();
      return function () { ro.disconnect(); };
    }, [p.breakpoint]);
    useEffect(function () {
      if (!open[0] && menu[0] == null) return;
      function down(e) { if (root.current && !root.current.contains(e.target)) { open[1](false); menu[1](null); } }
      function key(e) { if (e.key === 'Escape') shut(true); }
      document.addEventListener('mousedown', down);
      document.addEventListener('keydown', key);
      return function () { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
    }, [open[0], menu[0]]);
    useEffect(function () {   // the open sheet owns the screen: no page scroll behind it
      if (!open[0] || !compact[0]) return;
      var prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
      return function () { document.body.style.overflow = prev; };
    }, [open[0], compact[0]]);
    useEffect(function () { if (!compact[0]) open[1](false); else menu[1](null); }, [compact[0]]);
    function shut(refocus) {
      var el = root.current;
      if (refocus && el) {
        var t = menu[0] != null ? el.querySelector('[data-menu="' + menu[0] + '"]') : el.querySelector('.hs-navbar-toggle');
        if (t && el.contains(document.activeElement)) t.focus();
      }
      open[1](false); menu[1](null);
    }
    function hoverOpen(i) { clearTimeout(closeT.current); menu[1](i); }
    function hoverClose() { clearTimeout(closeT.current); closeT.current = setTimeout(function () { menu[1](null); }, 140); }
    function go(l) { return function (e) { shut(false); if (l.onClick) l.onClick(e); }; }
    function anchor(l, key, cls, extra) {
      return h(l.href ? 'a' : 'button', Object.assign(l.href ? { href: l.href } : { type: 'button' }, {
        key: key, className: cls, 'aria-current': l.current ? 'page' : undefined, onClick: go(l)
      }, extra || {}), extra && extra.children);
    }
    function panel(l, i) {
      var items = l.items || [];
      return h('div', {
        id: uid + '-m' + i, className: 'hs-navbar-panel', 'data-cols': items.length > 6 ? 2 : 1, style: { '--rows': Math.ceil(items.length / 2) }, 'data-open': menu[0] === i ? '' : undefined,
        inert: !(menu[0] === i), onMouseEnter: function () { hoverOpen(i); }, onMouseLeave: hoverClose
      }, h('div', { className: 'hs-navbar-panel-grid' }, items.map(function (it, j) {
        return anchor(it, j, 'hs-navbar-item', { children: [
          h('span', { key: 'l', className: 'hs-navbar-item-label' }, it.label),
          it.description ? h('span', { key: 'd', className: 'hs-navbar-item-desc' }, it.description) : null] });
      })));
    }
    var name = p.label || 'Main';
    var isCompact = compact[0];
    var row = h('div', { className: 'hs-navbar-row' },
      links.length && isCompact ? h(IconButton, {
        className: 'hs-navbar-toggle', label: open[0] ? 'Close menu' : 'Open menu', 'aria-expanded': open[0], 'aria-controls': uid + '-sheet',
        onClick: function () { open[1](!open[0]); acc[1](null); }
      }, h(IconSwap, { name: open[0] ? 'cancel-01' : 'menu-01' })) : null,
      p.brand != null ? h(p.brandHref ? 'a' : 'span', { className: 'hs-navbar-brand', href: p.brandHref }, p.brand) : null,
      links.length && !isCompact ? h('nav', { className: 'hs-navbar-links', 'aria-label': name },
        links.map(function (l, i) {
          if (!l.items || !l.items.length) return anchor(l, i, 'hs-navbar-link', { children: l.label, onMouseEnter: function () { if (menu[0] != null) hoverClose(); } });
          return h('div', { key: i, className: 'hs-navbar-menu', onMouseEnter: function () { hoverOpen(i); }, onMouseLeave: hoverClose },
            h('button', {
              type: 'button', className: 'hs-navbar-link', 'data-menu': i, 'aria-expanded': menu[0] === i, 'aria-controls': uid + '-m' + i,
              'aria-current': l.current ? 'page' : undefined,
              onClick: function () { clearTimeout(closeT.current); menu[1](menu[0] === i ? null : i); },
              onKeyDown: function (e) {
                if (e.key === 'ArrowDown') { e.preventDefault(); menu[1](i); setTimeout(function () { var f = root.current && root.current.querySelector('#' + CSS.escape(uid + '-m' + i) + ' .hs-navbar-item'); if (f) f.focus(); }, 30); }
              }
            }, l.label),
            panel(l, i));
        })) : null,
      !(isCompact && open[0]) ? h('div', { className: 'hs-navbar-actions' },
        search ? h(IconButton, {
          className: 'hs-navbar-search', icon: 'search-01', label: search.label || 'Search', 'aria-haspopup': 'dialog', 'aria-expanded': finding[0],
          'aria-keyshortcuts': search.shortcut === false ? undefined : 'Meta+K Control+K',
          onClick: function () { menu[1](null); finding[1](true); }
        }) : null,
        p.actions) : null);
    var sheet = links.length && isCompact ? h('div', { id: uid + '-sheet', className: 'hs-navbar-sheet', 'data-open': open[0] ? '' : undefined, inert: !(open[0]) },
      h('nav', { className: 'hs-navbar-sheet-links', 'aria-label': name + ' menu' },
        links.map(function (l, i) {
          if (!l.items || !l.items.length) return anchor(l, i, 'hs-navbar-sheetlink', { children: l.label });
          var on = acc[0] === i;
          return h('div', { key: i, className: 'hs-navbar-acc', 'data-open': on ? '' : undefined },
            h('button', { type: 'button', className: 'hs-navbar-sheetlink', 'aria-expanded': on, onClick: function () { acc[1](on ? null : i); } },
              h('span', null, l.label), h(Icon, { name: 'arrow-down-01', size: 20, className: 'hs-navbar-chev' })),
            h('div', { className: 'hs-navbar-acc-body', inert: !(on) },
              h('div', { className: 'hs-navbar-acc-inner' }, l.items.map(function (it, j) { return anchor(it, j, 'hs-navbar-subitem', { children: it.label }); }))));
        })),
      (p.sheetActions || p.actions) ? h('div', { className: 'hs-navbar-sheet-foot' }, p.sheetActions || p.actions) : null) : null;
    return h('header', {
      ref: root, className: cx('hs-navbar', p.sticky && 'hs-navbar-sticky', isCompact && 'is-compact', p.className),
      'data-open': open[0] && isCompact ? '' : undefined, 'data-menu-open': menu[0] != null ? '' : undefined
    }, h('div', { className: 'hs-navbar-inner' }, row, sheet),
      search ? h(SearchDialog, Object.assign({}, search, { open: finding[0], onClose: function () { finding[1](false); } })) : null,
      pill ? h('div', { className: 'hs-navpill-wrap', 'data-show': away[0] && !open[0] ? '' : undefined, inert: !(away[0] && !open[0]) },
        h('div', { ref: pillRef, className: 'hs-navpill', 'data-open': pillMenu[0] ? '' : undefined },
          h('div', { className: 'hs-navpill-bar' },
            h('div', { className: 'hs-navpill-title' },
              pill.icon ? h(Icon, { name: pill.icon, size: 20 }) : null,
              h('span', { className: 'hs-navpill-name' }, pill.title != null ? pill.title : p.brand),
              pill.sections && pill.sections.length ? h(IconButton, {
                className: 'hs-navpill-toggle', label: pillMenu[0] ? 'Hide sections' : 'Show sections', 'aria-expanded': pillMenu[0], 'aria-controls': uid + '-pill',
                onClick: function () { pillMenu[1](!pillMenu[0]); }
              }, h(Icon, { name: 'arrow-down-01', size: 16, className: 'hs-navpill-chev' })) : null),
            pill.action ? h('div', { className: 'hs-navpill-action' }, pill.action) : null),
          pill.sections && pill.sections.length ? h('nav', { id: uid + '-pill', className: 'hs-navpill-menu', 'aria-label': (pill.title || 'Page') + ' sections', inert: !(pillMenu[0]) },
            pill.sections.map(function (sec, i) {
              return h('a', { key: i, href: sec.href, className: 'hs-navpill-item', 'aria-current': sec.current ? 'true' : undefined,
                onClick: function (e) { pillMenu[1](false); if (sec.onClick) sec.onClick(e); } }, sec.label);
            })) : null)) : null);
  }

  function Hero(p) {
    var size = p.size || 'lg', align = p.align || 'center';
    var lines = [
      p.eyebrow != null ? h('div', { key: 'eyebrow', className: 'hs-hero-eyebrow' }, p.eyebrow) : null,
      h(p.headingLevel || 'h1', { key: 'title', className: 'hs-hero-title' }, p.title),
      p.description != null ? h('p', { key: 'desc', className: 'hs-hero-desc' }, p.description) : null,
      p.actions != null ? h('div', { key: 'actions', className: 'hs-hero-actions' }, p.actions) : null
    ].filter(Boolean);
    return h('section', { className: cx('hs-hero', 'hs-hero-' + size, 'hs-hero-' + align, p.className), style: p.style },
      h('div', { className: 'hs-hero-text' }, p.reveal === false ? lines : h(TextReveal, null, lines)),
      p.children != null ? h('div', { className: 'hs-hero-media' }, p.children) : null);
  }

  /* ---- Footer: name, grouped link columns, a bottom row with Cookies and a language picker ---- */
  var DEFAULT_COOKIES = [
    { id: 'necessary', label: 'Strictly necessary', description: 'The site needs these to work: security, signing in and support. They can’t be turned off.', required: true },
    { id: 'analytics', label: 'Analytics', description: 'These show how people use the site, so I can measure traffic and make it better.', defaultChecked: true },
    { id: 'marketing', label: 'Marketing measurement', description: 'These measure how well marketing works.', defaultChecked: true },
    { id: 'personalized', label: 'Personalized marketing', description: 'These personalize and measure marketing on other platforms.', defaultChecked: true }
  ];
  function cookieDefaults(cats) { var v = {}; cats.forEach(function (c) { v[c.id] = c.required ? true : c.defaultChecked !== false; }); return v; }

  function CookieDialog(p) {
    var cats = p.categories || DEFAULT_COOKIES;
    var draft = useState(null), box = useRef(null);
    var uid = React.useId ? React.useId() : 'hs-cookies';
    useEffect(function () {
      if (!p.open) return;
      draft[1](Object.assign(cookieDefaults(cats), p.value || {}));
      var prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
      var back = document.activeElement;
      var t = setTimeout(function () { var f = box.current && box.current.querySelector('input:not(:disabled), button'); if (f) f.focus(); }, 0);
      return function () { clearTimeout(t); document.body.style.overflow = prev; if (back && back.focus) back.focus(); };
    }, [p.open]);
    if (!p.open || !draft[0]) return null;
    var v = draft[0];
    function trap(e) {
      if (e.key === 'Escape') { e.stopPropagation(); p.onClose(); return; }
      if (e.key !== 'Tab' || !box.current) return;
      var f = [].slice.call(box.current.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled)'));
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
    var node = h('div', { className: 'hs-cookies-scrim', onMouseDown: function (e) { if (e.target === e.currentTarget) p.onClose(); } },
      h('div', { ref: box, className: 'hs-cookies', role: 'dialog', 'aria-modal': true, 'aria-labelledby': uid + '-t', 'aria-describedby': uid + '-d', onKeyDown: trap },
        h('h2', { id: uid + '-t', className: 'hs-cookies-title' }, p.title || 'Cookie preferences'),
        h('p', { id: uid + '-d', className: 'hs-cookies-desc' }, p.description || 'Sites and apps use cookies to store and read small bits of data on your device. You can change these any time.',
          p.learnMoreHref ? h(React.Fragment, null, ' ', h('a', { href: p.learnMoreHref }, 'Learn more')) : null),
        h('div', { className: 'hs-cookies-list' }, cats.map(function (c) {
          return h('div', { key: c.id, className: 'hs-cookies-row' },
            h(Checkbox, { checked: !!v[c.id], disabled: !!c.required, onChange: function (on) { var n = Object.assign({}, v); n[c.id] = on; draft[1](n); } },
              h('span', { className: 'hs-cookies-label' }, c.label)),
            c.description ? h('p', { className: 'hs-cookies-note' }, c.description) : null);
        })),
        h('div', { className: 'hs-cookies-foot' },
          h(Button, { variant: 'primary', size: 'lg', onClick: function () { if (p.onChange) p.onChange(v); p.onClose(); } }, p.doneLabel || 'Done'))));
    return window.ReactDOM && ReactDOM.createPortal ? ReactDOM.createPortal(node, document.querySelector("[data-ds-root]") || document.body) : node;
  }

  function LanguagePicker(p) {
    var opts = p.options || [];
    var open = useState(false), q = useState(''), act = useState(0), root = useRef(null), field = useRef(null);
    var uid = React.useId ? React.useId() : 'hs-lang';
    var cur = opts.filter(function (o) { return o.code === p.value; })[0] || opts[0] || { label: '' };
    useEffect(function () {
      if (!open[0]) return;
      q[1](''); act[1](0);
      var t = setTimeout(function () { if (field.current) field.current.focus(); }, 0);
      function down(e) { if (root.current && !root.current.contains(e.target)) open[1](false); }
      document.addEventListener('mousedown', down);
      return function () { clearTimeout(t); document.removeEventListener('mousedown', down); };
    }, [open[0]]);
    var needle = q[0].trim().toLowerCase();
    var rest = opts.filter(function (o) { return o.code !== cur.code; });
    var list = (needle ? opts : rest).filter(function (o) { return !needle || (o.label + ' ' + (o.region || '') + ' ' + (o.english || '') + ' ' + o.code).toLowerCase().indexOf(needle) !== -1; });
    function choose(o) { open[1](false); var b = root.current && root.current.querySelector('.hs-lang-btn'); if (b) b.focus(); if (o && p.onChange) p.onChange(o.code); }
    function key(e) {
      if (e.key === 'Escape') { e.preventDefault(); choose(null); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); if (!list.length) return;
        var n = (act[0] + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length; act[1](n);
        setTimeout(function () { var el = root.current && root.current.querySelector('.hs-lang-opt[data-active]'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); }, 0);
      } else if (e.key === 'Enter') { e.preventDefault(); choose(list[act[0]]); }
    }
    function opt(o, i, extra) {
      return h('button', Object.assign({
        key: o.code, type: 'button', role: 'option', id: uid + '-' + o.code, className: 'hs-lang-opt', 'aria-selected': o.code === cur.code, lang: o.code,
        'data-active': i === act[0] ? '' : undefined, onMouseMove: function () { if (i >= 0 && i !== act[0]) act[1](i); }, onClick: function () { choose(o); }
      }, extra || {}),
        h('span', { className: 'hs-lang-opt-text' },
          h('span', null, o.label, o.region ? h('span', { className: 'hs-lang-region' }, ' ' + o.region) : null),
          extra && extra.auto ? h('span', { className: 'hs-lang-auto' }, extra.auto) : null),
        o.code === cur.code ? h(Icon, { name: 'tick-02', size: 16 }) : null);
    }
    return h('div', { ref: root, className: 'hs-lang', 'data-open': open[0] ? '' : undefined },
      h('button', {
        type: 'button', className: 'hs-footer-ctl hs-lang-btn', 'aria-haspopup': 'listbox', 'aria-expanded': open[0], 'aria-controls': uid + '-pop',
        'aria-label': (p.label || 'Language') + ': ' + cur.label + (cur.region ? ' ' + cur.region : ''),
        onClick: function () { open[1](!open[0]); }
      }, h(Icon, { name: 'translate', size: 16 }), h('span', null, cur.label), cur.region ? h('span', { className: 'hs-lang-region' }, cur.region) : null),
      h('div', { id: uid + '-pop', className: 'hs-lang-pop', inert: !(open[0]) },
        h('div', { className: 'hs-lang-search' },
          h(Icon, { name: 'search-01', size: 16 }),
          h('input', {
            ref: field, type: 'text', placeholder: p.searchPlaceholder || 'Search languages', value: q[0], 'aria-label': p.searchPlaceholder || 'Search languages',
            role: 'combobox', 'aria-expanded': open[0], 'aria-controls': uid + '-list', 'aria-activedescendant': list[act[0]] ? uid + '-' + list[act[0]].code : undefined,
            onChange: function (e) { q[1](e.target.value); act[1](0); }, onKeyDown: key
          })),
        h('div', { id: uid + '-list', className: 'hs-lang-list', role: 'listbox', 'aria-label': p.label || 'Language' },
          !needle && cur.code ? h(React.Fragment, null, opt(cur, -1, { auto: p.autoDetected ? 'Auto-detected' : null }), h('div', { className: 'hs-lang-sep', role: 'separator' })) : null,
          list.length ? list.map(function (o, i) { return opt(o, i); }) : h('div', { className: 'hs-lang-empty' }, 'No language matches “' + q[0].trim() + '”'))));
  }

  function Footer(p) {
    var cookiesOpen = useState(false);
    var cookieVal = useControlled(p.cookies && p.cookies.value, p.cookies ? Object.assign(cookieDefaults(p.cookies.categories || DEFAULT_COOKIES), p.cookies.defaultValue || {}) : null, p.cookies && p.cookies.onChange);
    var lang = useControlled(p.language && p.language.value, p.language ? (p.language.defaultValue || (p.language.options && p.language.options[0] && p.language.options[0].code)) : null, p.language && p.language.onChange);
    var cols = p.columns || [];
    function link(l, i) {
      return h('li', { key: i }, h(l.href ? 'a' : 'button', Object.assign(l.href ? { href: l.href } : { type: 'button' }, { className: 'hs-footer-link', onClick: l.onClick }), l.label));
    }
    function group(c, key) {
      var id = 'hs-footer-' + key + '-' + String(c.title).replace(/\W+/g, '-');
      return h('nav', { key: key, className: 'hs-footer-col', 'aria-labelledby': id },
        h('h2', { id: id, className: 'hs-footer-title' }, c.title),
        h('ul', { className: 'hs-footer-list' }, (c.links || []).map(link)));
    }
    var hasBottom = p.note != null || p.children != null || p.cookies || p.language;
    return h('footer', { className: cx('hs-footer', p.className), style: p.style },
      h('div', { className: 'hs-footer-top' },
        (p.brand != null || p.description != null) ? h('div', { className: 'hs-footer-about' },
          p.brand != null ? h(p.brandHref ? 'a' : 'span', { className: 'hs-footer-brand', href: p.brandHref }, p.brand) : null,
          p.description != null ? h('p', { className: 'hs-footer-desc' }, p.description) : null) : null,
        cols.length ? h('div', { className: 'hs-footer-cols', style: { '--cols': cols.length } }, cols.map(function (c, i) {
          return Array.isArray(c)
            ? h('div', { key: i, className: 'hs-footer-stack' }, c.map(function (g, j) { return group(g, i + '-' + j); }))
            : group(c, String(i));
        })) : null),
      hasBottom ? h('div', { className: 'hs-footer-bottom' },
        p.note != null ? h('span', { className: 'hs-footer-note' }, p.note) : null,
        h('div', { className: 'hs-footer-extra' },
          p.children,
          p.cookies ? h('button', { type: 'button', className: 'hs-footer-ctl', 'aria-haspopup': 'dialog', onClick: function () { cookiesOpen[1](true); } },
            h(Icon, { name: 'cookie', size: 16 }), h('span', null, p.cookies.label || 'Cookies')) : null,
          p.language ? h(LanguagePicker, Object.assign({}, p.language, { value: lang[0], onChange: function (c) { lang[1](c); } })) : null)) : null,
      p.cookies ? h(CookieDialog, Object.assign({}, p.cookies, { open: cookiesOpen[0], value: cookieVal[0], onClose: function () { cookiesOpen[1](false); }, onChange: function (v) { cookieVal[1](v); } })) : null);
  }

  var api = {
    Icon: Icon, Spinner: Spinner, StatusDot: StatusDot, Avatar: Avatar, Kbd: Kbd,
    Button: Button, IconButton: IconButton, SegmentedControl: SegmentedControl, Tabs: Tabs, TabStrip: TabStrip,
    NavItem: NavItem, SidebarSection: SidebarSection, ThreadItem: ThreadItem, AppShell: AppShell,
    Composer: Composer, SearchField: SearchField, ResultList: ResultList,
    Menu: Menu, MenuItem: MenuItem, MenuSeparator: MenuSeparator, MenuLabel: MenuLabel,
    CommandPalette: CommandPalette, Tooltip: Tooltip,
    Message: Message, Timestamp: Timestamp, Code: Code, CodeBlock: CodeBlock, highlight: tintCode, LoginForm: LoginForm, SearchDialog: SearchDialog, CookieDialog: CookieDialog, LanguagePicker: LanguagePicker,
    ActivityLog: ActivityLog, ActivityStep: ActivityStep,
    SuggestionRow: SuggestionRow, Tile: Tile, FileCard: FileCard, ListRow: ListRow,
    PlaceCard: PlaceCard, RatingPin: RatingPin, Timeline: Timeline, ProfileCard: ProfileCard, Field: Field,
    NumberPop: NumberPop, TextSwap: TextSwap, IconSwap: IconSwap, GooeyPlus: GooeyPlus, AvatarGroup: AvatarGroup, CardStack: CardStack,
    TextField: TextField, Skeleton: Skeleton, SkeletonReveal: SkeletonReveal, TextReveal: TextReveal, ShimmerText: ShimmerText,
    OrganicShimmer: OrganicShimmer, MorphMenu: MorphMenu, Toast: Toast, LikeButton: LikeButton, LearnMore: LearnMore, Checkbox: Checkbox,
    Gradient: Gradient, ComponentPreview: ComponentPreview, AppExample: AppExample, Showcase: Showcase, AskAI: AskAI, AppIcon: AppIcon, AppGrid: AppGrid, FileIcon: FileIcon, NavBar: NavBar, Hero: Hero, Footer: Footer
  };
  window.Alto = Object.assign(window.Alto || {}, api);
})(host);
