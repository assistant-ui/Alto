/* @ds-bundle: {"format":4,"namespace":"Alto","components":[{"name":"Button"},{"name":"IconButton"},{"name":"NavBar"},{"name":"Footer"},{"name":"SearchField"},{"name":"Kbd"},{"name":"CommandPalette"},{"name":"Tooltip"},{"name":"CodeBlock"},{"name":"ListRow"},{"name":"IconSwap"},{"name":"Checkbox"},{"name":"Icon"}]} */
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
  var ICON_NODES = {"cookie":[["path",{"d":"M12.0579 22C16.9725 22 21.0638 18.4937 21.9416 13.8586C22.1996 12.4967 21.5931 12.5686 20.3101 12.3438C19.3996 12.1844 18.5498 11.5667 18.2333 10.588C18.0178 9.9216 17.9376 9.89475 17.2352 9.86554C15.7861 9.80529 14.625 8.2689 15.2032 7.02602C15.419 6.56236 15.412 6.50892 15.0078 6.19448C14.3005 5.6443 13.9706 4.6166 14.0978 3.62604C14.2347 2.5591 14.3147 2.1747 13.1854 2.05455C7.45657 1.44501 2 6.0196 2 11.9948C2 17.5205 6.50308 22 12.0579 22Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M12.0078 18L11.9988 18","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"2"}],["path",{"d":"M10 6L9 7","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M17 14L16 15","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M7 15L8 16","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M11.125 12H11M11.25 12C11.25 12.1381 11.1381 12.25 11 12.25C10.8619 12.25 10.75 12.1381 10.75 12C10.75 11.8619 10.8619 11.75 11 11.75C11.1381 11.75 11.25 11.8619 11.25 12Z","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M6.125 10H6M6.25 10C6.25 10.1381 6.13807 10.25 6 10.25C5.86193 10.25 5.75 10.1381 5.75 10C5.75 9.86193 5.86193 9.75 6 9.75C6.13807 9.75 6.25 9.86193 6.25 10Z","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}]],"translate":[["path",{"d":"M5 5.82759H7.7M11 5.82759H9.5M7.7 5.82759H9.5M7.7 5.82759V5M9.5 5.82759C9.18351 6.95937 8.52075 8.02923 7.76429 8.96946M5.83571 11C6.44723 10.4377 7.13788 9.74802 7.76429 8.96946M7.76429 8.96946C7.37857 8.51724 6.83857 7.78558 6.68429 7.45455M7.76429 8.96946L8.92143 10.1724","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M13.5 19L14.3333 17M18.5 19L17.6667 17M14.3333 17L16 13L17.6667 17M14.3333 17H17.6667","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M14 10V8C14 5.17157 14 3.75736 13.1213 2.87868C12.2426 2 10.8284 2 8 2C5.17157 2 3.75736 2 2.87868 2.87868C2 3.75736 2 5.17157 2 8C2 10.8284 2 12.2426 2.87868 13.1213C3.75736 14 5.17157 14 8 14H10","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M10 16C10 13.1716 10 11.7574 10.8787 10.8787C11.7574 10 13.1716 10 16 10C18.8284 10 20.2426 10 21.1213 10.8787C22 11.7574 22 13.1716 22 16C22 18.8284 22 20.2426 21.1213 21.1213C20.2426 22 18.8284 22 16 22C13.1716 22 11.7574 22 10.8787 21.1213C10 20.2426 10 18.8284 10 16Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M4 16.5C4 17.9045 4 18.6067 4.33706 19.1111C4.48298 19.3295 4.67048 19.517 4.88886 19.6629C5.39331 20 6.09554 20 7.5 20","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M20 7.5C20 6.09554 20 5.39331 19.6629 4.88886C19.517 4.67048 19.3295 4.48298 19.1111 4.33706C18.6067 4 17.9045 4 16.5 4","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"github":[["path",{"d":"M10 20.5675C6.57143 21.7248 3.71429 20.5675 2 17","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M10 22V18.7579C10 18.1596 10.1839 17.6396 10.4804 17.1699C10.6838 16.8476 10.5445 16.3904 10.1771 16.2894C7.13394 15.4528 5 14.1077 5 9.64606C5 8.48611 5.38005 7.39556 6.04811 6.4464C6.21437 6.21018 6.29749 6.09208 6.31748 5.9851C6.33746 5.87813 6.30272 5.73852 6.23322 5.45932C5.95038 4.32292 5.96871 3.11619 6.39322 2.02823C6.39322 2.02823 7.27042 1.74242 9.26698 2.98969C9.72282 3.27447 9.95075 3.41686 10.1515 3.44871C10.3522 3.48056 10.6206 3.41384 11.1573 3.28041C11.8913 3.09795 12.6476 3 13.5 3C14.3524 3 15.1087 3.09795 15.8427 3.28041C16.3794 3.41384 16.6478 3.48056 16.8485 3.44871C17.0493 3.41686 17.2772 3.27447 17.733 2.98969C19.7296 1.74242 20.6068 2.02823 20.6068 2.02823C21.0313 3.11619 21.0496 4.32292 20.7668 5.45932C20.6973 5.73852 20.6625 5.87813 20.6825 5.9851C20.7025 6.09207 20.7856 6.21019 20.9519 6.4464C21.6199 7.39556 22 8.48611 22 9.64606C22 14.1077 19.8661 15.4528 16.8229 16.2894C16.4555 16.3904 16.3162 16.8476 16.5196 17.1699C16.8161 17.6396 17 18.1596 17 18.7579V22","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"add-01":[["path",{"d":"M12.001 4.00101V20.001","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M20.001 12.001L4.00098 12.001","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"arrow-down-01":[["path",{"d":"M18 9.00005C18 9.00005 13.5811 15 12 15C10.4188 15 6 9 6 9","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"arrow-left-02":[["path",{"d":"M5.5 12.002H19","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M10.9999 18.002C10.9999 18.002 4.99998 13.583 4.99997 12.0019C4.99996 10.4208 11 6.00195 11 6.00195","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"arrow-right-02":[["path",{"d":"M18.5 12L4.99997 12","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M13 18C13 18 19 13.5811 19 12C19 10.4188 13 6 13 6","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"arrow-up-02":[["path",{"d":"M12 5.5V19","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M18 11C18 11 13.5811 5.00001 12 5C10.4188 4.99999 6 11 6 11","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"at":[["path",{"d":"M15.6 8.40033V12.9003C15.6 14.3915 16.8088 15.6003 18.3 15.6003C19.7912 15.6003 21 14.3915 21 12.9003V12C21 7.02944 16.9706 3 12 3C7.02944 3 3 7.02944 3 12C3 16.9706 7.02944 21 12 21C14.0265 21 15.8965 20.3302 17.4009 19.2M15.6 12.0003C15.6 13.9886 13.9882 15.6003 12 15.6003C10.0118 15.6003 8.4 13.9886 8.4 12.0003C8.4 10.0121 10.0118 8.40033 12 8.40033C13.9882 8.40033 15.6 10.0121 15.6 12.0003Z","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}]],"book-open-01":[["path",{"d":"M7.99978 3.5H6.60021C4.43183 3.5 3.34764 3.5 2.67399 4.17362C2.00034 4.84724 2.00029 5.93144 2.00021 8.09982L2 13.3998C1.99992 15.5684 1.99987 16.6526 2.67353 17.3263C3.34719 18 4.43146 18 6.6 18H8.95042C10.4329 18 11.7092 19.0464 11.9999 20.5V5.5C11.0556 4.24097 9.99989 3.5 7.99978 3.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M16.0001 3.5H17.3997C19.5681 3.5 20.6523 3.5 21.3259 4.17362C21.9996 4.84724 21.9996 5.93144 21.9997 8.09982L21.9999 13.3998C22 15.5684 22 16.6526 21.3264 17.3263C20.6527 18 19.5684 18 17.3999 18H15.0495C13.567 18 12.2907 19.0464 12 20.5V5.5C12.9443 4.24097 14 3.5 16.0001 3.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"browser":[["path",{"d":"M3 12C3 7.75736 3 5.63604 4.31802 4.31802C5.63604 3 7.75736 3 12 3C16.2426 3 18.364 3 19.682 4.31802C21 5.63604 21 7.75736 21 12C21 16.2426 21 18.364 19.682 19.682C18.364 21 16.2426 21 12 21C7.75736 21 5.63604 21 4.31802 19.682C3 18.364 3 16.2426 3 12Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M3 9H21","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"cancel-01":[["path",{"d":"M18.9991 19L5 5.00098","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M19 5L5.00092 18.999","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"computer-terminal-01":[["path",{"d":"M7.5 7.5L8.72654 8.55719C9.24218 9.00163 9.5 9.22386 9.5 9.5C9.5 9.77614 9.24218 9.99836 8.72654 10.4428L7.5 11.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M11.5 12.5H15.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12 21C15.7497 21 17.6246 21 18.9389 20.0451C19.3634 19.7367 19.7367 19.3634 20.0451 18.9389C21 17.6246 21 15.7497 21 12C21 8.25027 21 6.3754 20.0451 5.06107C19.7367 4.6366 19.3634 4.26331 18.9389 3.95491C17.6246 3 15.7497 3 12 3C8.25027 3 6.3754 3 5.06107 3.95491C4.6366 4.26331 4.26331 4.6366 3.95491 5.06107C3 6.3754 3 8.25027 3 12C3 15.7497 3 17.6246 3.95491 18.9389C4.26331 19.3634 4.6366 19.7367 5.06107 20.0451C6.3754 21 8.25027 21 12 21Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"copy-01":[["path",{"d":"M7.5 14.5C7.5 11.2002 7.5 9.55025 8.52513 8.52513C9.55025 7.5 11.2002 7.5 14.5 7.5C17.7998 7.5 19.4497 7.5 20.4749 8.52513C21.5 9.55025 21.5 11.2002 21.5 14.5C21.5 17.7998 21.5 19.4497 20.4749 20.4749C19.4497 21.5 17.7998 21.5 14.5 21.5C11.2002 21.5 9.55025 21.5 8.52513 20.4749C7.5 19.4497 7.5 17.7998 7.5 14.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M7.5 16.5C6.10355 16.5 5.40533 16.5 4.84402 16.3036C3.83866 15.9518 3.0482 15.1613 2.69641 14.156C2.5 13.5947 2.5 12.8964 2.5 11.5V9.5C2.5 6.20017 2.5 4.55025 3.52513 3.52513C4.55025 2.5 6.20017 2.5 9.5 2.5H11.5C12.8964 2.5 13.5947 2.5 14.156 2.69641C15.1613 3.0482 15.9518 3.83866 16.3036 4.84402C16.5 5.40533 16.5 6.10355 16.5 7.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"download-01":[["path",{"d":"M2.99969 17.0002C2.99969 17.9302 2.99969 18.3952 3.10192 18.7767C3.37932 19.8119 4.18796 20.6206 5.22324 20.898C5.60474 21.0002 6.06972 21.0002 6.99969 21.0002L16.9997 21.0002C17.9297 21.0002 18.3947 21.0002 18.7762 20.898C19.8114 20.6206 20.6201 19.8119 20.8975 18.7767C20.9997 18.3952 20.9997 17.9302 20.9997 17.0002","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M16.4998 11.5002C16.4998 11.5002 13.1856 16.0002 11.9997 16.0002C10.8139 16.0002 7.49976 11.5002 7.49976 11.5002M11.9997 15.0002V3.00016","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"file-01":[["path",{"d":"M8 7L16 7","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M8 11L12 11","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M13 21.5V21C13 18.1716 13 16.7574 13.8787 15.8787C14.7574 15 16.1716 15 19 15H19.5M20 13.3431V10C20 6.22876 20 4.34315 18.8284 3.17157C17.6569 2 15.7712 2 12 2C8.22877 2 6.34315 2 5.17157 3.17157C4 4.34314 4 6.22876 4 10L4 14.5442C4 17.7892 4 19.4117 4.88607 20.5107C5.06508 20.7327 5.26731 20.9349 5.48933 21.1139C6.58831 22 8.21082 22 11.4558 22C12.1614 22 12.5141 22 12.8372 21.886C12.9044 21.8623 12.9702 21.835 13.0345 21.8043C13.3436 21.6564 13.593 21.407 14.0919 20.9081L18.8284 16.1716C19.4065 15.5935 19.6955 15.3045 19.8478 14.9369C20 14.5694 20 14.1606 20 13.3431Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"file-zip":[["path",{"d":"M4 22V9.45584C4 6.21082 4 4.58831 4.88607 3.48933C5.06508 3.26731 5.26731 3.06508 5.48933 2.88607C6.58831 2 8.21082 2 11.4558 2C12.1614 2 12.5141 2 12.8372 2.11401C12.9044 2.13772 12.9702 2.165 13.0345 2.19575C13.3436 2.34355 13.593 2.593 14.0919 3.09188L18.8284 7.82843C19.4065 8.40649 19.6955 8.69552 19.8478 9.06306C20 9.4306 20 9.83935 20 10.6569V14C20 17.7712 20 19.6569 18.8284 20.8284C17.8971 21.7598 16.5144 21.9508 14.0919 21.9899M13 2.5V3C13 5.82843 13 7.24264 13.8787 8.12132C14.7574 9 16.1716 9 19 9H19.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M7.5 5.5H7M10 7.5H9.5M7.5 9.5H7M10 11.5226H9.5M7.5 13.5H7","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M11 22.0001V19C11 17.8954 10.1046 17 9 17C7.89543 17 7 17.8954 7 19V22.0001H11Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"folder-open":[["path",{"d":"M3.93802 21H14.9395C17.1335 21 18.2305 21 19.0351 20.3884C19.8398 19.7768 20.1334 18.7198 20.7206 16.6059L21.9197 12.289C21.973 12.0972 22 11.8991 22 11.7001C22 10.485 21.015 9.5 19.7999 9.5H12.5634C10.5123 9.5 9.48671 9.5 8.71918 10.0273C8.59312 10.1139 8.47387 10.21 8.36246 10.3148C7.68418 10.9528 7.46632 11.9549 7.03061 13.9592L5.83181 19.4737C5.63814 20.3646 4.84972 21 3.93802 21ZM3.93802 21C2.86768 21 2 20.1323 2 19.062V7.76613C2 5.53633 2 4.42144 2.68424 3.72186C2.69664 3.70918 2.70918 3.69664 2.72186 3.68424C3.42144 3 4.53633 3 6.76613 3C7.37053 3 7.67273 3 7.94502 3.11102C7.95015 3.11311 7.95527 3.11523 7.96038 3.11738C8.23142 3.23142 8.4451 3.4451 8.87248 3.87248L9.62132 4.62132C10.0549 5.05487 10.2716 5.27164 10.5473 5.38582C10.823 5.5 11.1295 5.5 11.7426 5.5H16.5C17.5245 5.5 18.0367 5.5 18.4454 5.65383C19.0922 5.89728 19.6027 6.40776 19.8462 7.0546C20 7.46331 20 7.97554 20 9","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"layers-01":[["path",{"d":"M8.64298 3.14559L6.93816 3.93362C4.31272 5.14719 3 5.75397 3 6.75C3 7.74603 4.31272 8.35281 6.93817 9.56638L8.64298 10.3544C10.2952 11.1181 11.1214 11.5 12 11.5C12.8786 11.5 13.7048 11.1181 15.357 10.3544L17.0618 9.56638C19.6873 8.35281 21 7.74603 21 6.75C21 5.75397 19.6873 5.14719 17.0618 3.93362L15.357 3.14559C13.7048 2.38186 12.8786 2 12 2C11.1214 2 10.2952 2.38186 8.64298 3.14559Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M20.788 11.0972C20.9293 11.2959 21 11.5031 21 11.7309C21 12.7127 19.6873 13.3109 17.0618 14.5072L15.357 15.284C13.7048 16.0368 12.8786 16.4133 12 16.4133C11.1214 16.4133 10.2952 16.0368 8.64298 15.284L6.93817 14.5072C4.31272 13.3109 3 12.7127 3 11.7309C3 11.5031 3.07067 11.2959 3.212 11.0972","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M20.3767 16.2661C20.7922 16.5971 21 16.927 21 17.3176C21 18.2995 19.6873 18.8976 17.0618 20.0939L15.357 20.8707C13.7048 21.6236 12.8786 22 12 22C11.1214 22 10.2952 21.6236 8.64298 20.8707L6.93817 20.0939C4.31272 18.8976 3 18.2995 3 17.3176C3 16.927 3.20778 16.5971 3.62334 16.2661","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"link-01":[["path",{"d":"M9.14339 10.691L9.35031 10.4841C11.329 8.50532 14.5372 8.50532 16.5159 10.4841C18.4947 12.4628 18.4947 15.671 16.5159 17.6497L13.6497 20.5159C11.671 22.4947 8.46279 22.4947 6.48405 20.5159C4.50532 18.5372 4.50532 15.329 6.48405 13.3503L6.9484 12.886","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}],["path",{"d":"M17.0516 11.114L17.5159 10.6497C19.4947 8.67095 19.4947 5.46279 17.5159 3.48405C15.5372 1.50532 12.329 1.50532 10.3503 3.48405L7.48405 6.35031C5.50532 8.32904 5.50532 11.5372 7.48405 13.5159C9.46279 15.4947 12.671 15.4947 14.6497 13.5159L14.8566 13.309","stroke":"currentColor","strokeLinecap":"round","strokeWidth":"1.5"}]],"menu-01":[["path",{"d":"M4 5L20 5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M4 12L20 12","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M4 19L20 19","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"message-01":[["path",{"d":"M21.9598 12.9919C21.6856 17.2342 18.3536 20.6134 14.1706 20.8915C13.4574 20.9389 12.7285 21.001 12 21.001C10.4054 21.001 8.95127 20.8637 7.44544 20.2902C7.44544 20.2902 5.56108 21.7589 3.69962 21.4587C3.31009 21.3959 3.11532 21.3644 3.00091 21.1343C2.8865 20.9042 3.00788 20.6756 3.25063 20.2185C3.65964 19.4483 3.92248 18.6737 3.80076 17.8306C3.73703 17.3892 3.50433 16.9974 3.27644 16.6136L3.26529 16.5948C2.62637 15.5188 2.12462 14.2975 2.04024 12.9919C1.98659 12.1617 1.98659 11.3019 2.04024 10.4717C2.31441 6.22935 5.64639 2.85011 9.8294 2.57205C11.2536 2.47738 12.7435 2.47719 14.1706 2.57205C18.3536 2.85011 21.6856 6.22935 21.9598 10.4717C22.0134 11.3019 22.0134 12.1617 21.9598 12.9919Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M8.75 14.501H15.25M8.75 9.50098H12.25","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"more-horizontal":[["path",{"d":"M6.00449 12.5V12M18.0045 12.5V12M12.0045 12.5V12M7.00449 12.5C7.00449 11.9477 6.55677 11.5 6.00449 11.5C5.4522 11.5 5.00449 11.9477 5.00449 12.5C5.00449 13.0523 5.4522 13.5 6.00449 13.5C6.55677 13.5 7.00449 13.0523 7.00449 12.5ZM19.0045 12.5C19.0045 11.9477 18.5568 11.5 18.0045 11.5C17.4522 11.5 17.0045 11.9477 17.0045 12.5C17.0045 13.0523 17.4522 13.5 18.0045 13.5C18.5568 13.5 19.0045 13.0523 19.0045 12.5ZM13.0045 12.5C13.0045 11.9477 12.5568 11.5 12.0045 11.5C11.4522 11.5 11.0045 11.9477 11.0045 12.5C11.0045 13.0523 11.4522 13.5 12.0045 13.5C12.5568 13.5 13.0045 13.0523 13.0045 12.5Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"plug-01":[["path",{"d":"M15.5 2V6M8.5 6V2","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M6.00446 7.61331C5.93719 6.74273 6.63957 6 7.53014 6H16.4699C17.3604 6 18.0628 6.74273 17.9955 7.61331L17.8117 9.99197C17.6796 11.7019 17.1011 13.3498 16.132 14.7773L15.5312 15.6622C14.9638 16.4979 14.0077 17 12.9838 17H11.0162C9.99228 17 9.03617 16.4979 8.46881 15.6622L7.86803 14.7773C6.89885 13.3498 6.32041 11.7019 6.18827 9.99197L6.00446 7.61331Z","stroke":"currentColor","strokeWidth":"1.5"}],["path",{"d":"M12 17V22","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M11 9H13","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"search-01":[["path",{"d":"M17 17L21 21","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M19 11C19 6.58172 15.4183 3 11 3C6.58172 3 3 6.58172 3 11C3 15.4183 6.58172 19 11 19C15.4183 19 19 15.4183 19 11Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"sliders-horizontal":[["path",{"d":"M2.99982 12.0002H10.9998","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M13.9998 5.00015L20.9998 5.00015","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M11.9998 19.0002L20.9998 19.0002","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M2.99982 5.00015H9.99982M9.99982 5.00015V3.00015M9.99982 5.00015V7.00015","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M2.99982 19.0002H7.99982M7.99982 19.0002V17.0002M7.99982 19.0002V21.0002","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M14.9998 12.0002L20.9998 12.0002M14.9998 12.0002V10.0002M14.9998 12.0002V14.0002","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"smart-phone-01":[["path",{"d":"M13.5 2H10.5C8.14298 2 6.96447 2 6.23223 2.73223C5.5 3.46447 5.5 4.64298 5.5 7V17C5.5 19.357 5.5 20.5355 6.23223 21.2678C6.96447 22 8.14298 22 10.5 22H13.5C15.857 22 17.0355 22 17.7678 21.2678C18.5 20.5355 18.5 19.357 18.5 17V7C18.5 4.64298 18.5 3.46447 17.7678 2.73223C17.0355 2 15.857 2 13.5 2Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}],["path",{"d":"M12.125 19H12M12.25 19C12.25 19.1381 12.1381 19.25 12 19.25C11.8619 19.25 11.75 19.1381 11.75 19C11.75 18.8619 11.8619 18.75 12 18.75C12.1381 18.75 12.25 18.8619 12.25 19Z","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]],"tick-02":[["path",{"d":"M5 14L8.5 17.5L19 6.5","stroke":"currentColor","strokeLinecap":"round","strokeLinejoin":"round","strokeWidth":"1.5"}]]};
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

  function SearchField(p) {
    var size = p.size || 'md';
    var rest = omit(p, ['size', 'className', 'shortcut']);
    return h('label', { className: cx('hs-search', 'hs-search-' + size, p.className) },
      h(Icon, { name: 'search-01', size: 16 }),
      h('input', Object.assign({ type: 'text', 'aria-label': p.placeholder }, rest, { className: 'hs-search-input' })),
      p.shortcut ? h(Kbd, null, p.shortcut) : null);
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

  /* ---- Motion ---------------------------------------------------------- */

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

  /* ---- NavBar: the top of a page outside the app ---- */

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
    NavBar: NavBar, Footer: Footer, Button: Button, Icon: Icon, IconSwap: IconSwap, IconButton: IconButton, ListRow: ListRow, Tooltip: Tooltip, CodeBlock: CodeBlock, SearchDialog: SearchDialog, SearchField: SearchField, Kbd: Kbd
  };
  window.Alto = Object.assign(window.Alto || {}, api);
})(host);
