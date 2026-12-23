import { useLayoutEffect, useRef } from 'react';
import { Dropdown } from '@/design-system/components';

/** Between a menu and the window's edge. */
const EDGE = 8;

/** The choices of a menu wider than its button, each in full under the pointer; the menu is moved left where it would go past the window. */
export const MenuRows = () => {
    const sMark = useRef<HTMLSpanElement>(null);
    useLayoutEffect(() => {
        const sMenu = sMark.current?.parentElement;
        if (!sMenu) return;
        let sMoved = 0;
        const fit = () => {
            const sOver = sMenu.getBoundingClientRect().right - sMoved - (window.innerWidth - EDGE);
            const sNext = sOver > 0 ? -sOver : 0;
            if (Math.abs(sNext - sMoved) < 0.5) return;
            sMoved = sNext;
            sMenu.style.marginLeft = `${sNext}px`;
        };
        fit();
        // the menu is given its place after it is drawn, and again when the page is scrolled
        const sObserver = new MutationObserver(fit);
        sObserver.observe(sMenu, { attributes: true, attributeFilter: ['style'] });
        return () => sObserver.disconnect();
    }, []);
    return (
        <>
            <span ref={sMark} hidden />
            <Dropdown.List>
                {(aOption, i) => (
                    <Dropdown.Option key={aOption.value} option={aOption} index={i}>
                        <span title={aOption.label}>{aOption.label}</span>
                    </Dropdown.Option>
                )}
            </Dropdown.List>
        </>
    );
};
