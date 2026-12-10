// tech text animation
(() => {
    const clamp = (num, min, max) => Math.min(Math.max(num, min), max);
    const approach = (current, target, dt, seconds) => current + (target - current) * (1 - Math.exp(-dt / seconds));

    const hexToRgb = (hex) => {
        let value = String(hex || '').replace('#', '');
        if (value.length === 3) value = value.replace(/./g, c => c + c);
        const number = parseInt(value.slice(0,6), 16);
        return Number.isNaN(number) ? [255,255,255] : [(number >> 16) & 255, (number >> 8) & 255, number & 255];
    };

    const rgba = (hex, alpha) => {
        const [r, g, b] = hexToRgb(hex);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    };

    const TechText = (selector, options = {}) => {
        const container = typeof selector === 'string' ? document.querySelector(selector) : selector;
        if (!container) return;

        const settings = {
            text: 'Welcome to NOVA Club',
            fontFamily: 'Bricolage Grotesque, sans-serif',
            fontWeight: 600,
            fontSize: 100,
            verticalOffset: -90,
            letterSpacing: -3,
            color: '#000000',
            accentColor: '#000000',
            reach: 180,
            draggable: true,
            sweep: false,
            speed: 1,
            labels: true,
            specks: 14,
            ...options
        };

        const canvas = document.createElement('canvas');
        canvas.className = 'tech-text-canvas';
        container.appendChild(canvas);
        const ctx = canvas.getContext('2d');
        const scratch = document.createElement('canvas');
        const scratchCtx = scratch.getContext('2d');

        let width, height = 1;
        let dpr = 1;
        let raf = 0;
        let last = performance.now();
        let clock = 0;
        let pulse = 0;
        let visible = true;
        let alive = true;
        let layoutKey = '';
        let view = null;
        let glyphs = [];
        let dragging = -1;
        let frameIndex = -1;
        let frameAlpha = 0;
        let presence = 0;
        let placed = false;

        const pointer = {x: 0, y: 0, inside: false};
        const lens = {x: 0, y: 0};
        const grab = {x: 0, y: 0};
        const frame = {x1: 0, y1: 0, x2: 0, y2: 0};

        const font = size => `${settings.fontWeight} ${size}px ${settings.fontFamily}`;
        const setFont = (target, size) => {
            target.font = font(size);
            target.textAlign = 'left';
            target.textBaseline = 'alphabetic';
        };

        const makeSprite = (glyph, outline) => {
            const pad = settings.strokeWidth || 2;
            const left = glyph.box.x1 - pad - 3;
            const top = glyph.box.y1 - pad - 3;
            const w = glyph.box.x2 - glyph.box.x1 + (pad+3) * 2;
            const h = glyph.box.y2 - glyph.box.y1 + (pad+3) * 2;

            const image = document.createElement('canvas');
            image.width = Math.max(1, Math.ceil(w * dpr));
            image.height = Math.max(1, Math.ceil(h * dpr));

            const c = image.getContext('2d');
            c.setTransform(dpr, 0, 0, dpr, -left * dpr, -top * dpr);
            setFont(c, view.size);

            if(outline){
                c.strokeStyle = settings.color;
                c.lineWidth = 2.5;
                c.setLineDash([4,2]);
                c.strokeText(glyph.char, glyph.x, view.baseline);
                c.setLineDash([]);
                c.globalCompositeOperation = 'destination-out';
                c.fillText(glyph.char, glyph.x, view.baseline);
                c.globalCompositeOperation = 'source-over';
            } else{
                c.fillStyle = settings.color;
                c.fillText(glyph.char, glyph.x, view.baseline);
            }

            return{image, left, top};
        };

        const ensureLayout = () => {
            const key = `${settings.text}|${width}|${height}|${dpr}|${settings.fontSize}|${settings.letterSpacing}`;
            if (key === layoutKey && view) return;
            layoutKey = key;

            setFont(scratchCtx, settings.fontSize);
            let metrics = scratchCtx.measureText(settings.text);
            
            const fit = Math.min(1, (width * 0.9) / Math.max(metrics.width, 1), (height * 0.68) / Math.max(metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent, 1));
            const size = settings.fontSize * fit;
            setFont(scratchCtx, size);
            metrics = scratchCtx.measureText(settings.text);

            const tracking = settings.letterSpacing || 0;
            const textWidth = metrics.width + tracking * (Array.from(settings.text).length-1);
            const textHeight = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
            const x = (width - textWidth) / 2;
            const baseline = (height - textHeight) / 2 + metrics.actualBoundingBoxAscent + settings.verticalOffset;

            view = {size, baseline, left: x, right: x + textWidth, top: baseline - metrics.actualBoundingBoxAscent, bottom: baseline + metrics.actualBoundingBoxDescent};

            glyphs = [];
            let prefix = '';

            for (const char of Array.from(settings.text)){
                prefix += char;
                if (!char.trim()) continue;

                const own = scratchCtx.measureText(char);
                const prefixWidth = scratchCtx.measureText(prefix).width;
                const trackingOffset = tracking * (prefix.length - 1);
                const gx = x + prefixWidth + trackingOffset - own.width;
                const glyph = {
                    char,
                    x: gx,
                    box: {
                        x1: gx - own.actualBoundingBoxLeft,
                        y1: baseline - own.actualBoundingBoxAscent,
                        x2: gx + own.actualBoundingBoxRight,
                        y2: baseline + own.actualBoundingBoxDescent
                    },
                    offset: {x:0, y:0},
                    velocity: {x:0, y:0},
                    outline: 0
                };

                glyph.fill = makeSprite(glyph, false);
                glyph.dashes = makeSprite(glyph, true);
                glyphs.push(glyph);
            }
            frameIndex = -1;
        };

        const blit = (art, dx = 0, dy = 0) => {
            ctx.drawImage(
                art.image,
                Math.round((art.left + dx) * dpr),
                Math.round((art.top + dy) * dpr)
            );
        };

        const glyphAt = (x, y) => {
            let best = -1;
            let bestDistance = Infinity;

            glyphs.forEach((glyph, index) => {
                const x1 = glyph.box.x1 + glyph.offset.x - 8;
                const y1 = glyph.box.y1 + glyph.offset.y - 8;
                const x2 = glyph.box.x2 + glyph.offset.x + 8;
                const y2 = glyph.box.y2 + glyph.offset.y + 8;
                
                if(x < x1 || x > x2 || y < y1 || y > y2){
                    return;
                }

                const centerX = (x1 + x2) / 2;
                const centerY = (y1 + y2) / 2;
                const distance = Math.hypot(x - centerX, y - centerY);

                if (distance < bestDistance){
                    bestDistance = distance;
                    best = index;
                }
            });

            return best;
        };

        const drawFrame = (index, alpha, animatedFrame = null) => {
            if (index < 0 || alpha < 0.01) return;
            const glyph = glyphs[index];

            ctx.save();
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            const padding = 4;

            const targetBox = animatedFrame || {
                x1: glyph.box.x1 + glyph.offset.x - padding,
                y1: glyph.box.y1 + glyph.offset.y - padding,
                x2: glyph.box.x2 + glyph.offset.x + padding,
                y2: glyph.box.y2 + glyph.offset.y + padding
            }

            const x1 = targetBox.x1;
            const x2 = targetBox.x2;
            const y1 = targetBox.y1;
            const y2 = targetBox.y2;

            const moved = Math.hypot(glyph.offset.x, glyph.offset.y);
            if (moved > 1){
                const centerX = (glyph.box.x1 + glyph.box.x2) / 2;
                const centerY = (glyph.box.y1 + glyph.box.y2) / 2;

                ctx.beginPath();
                ctx.moveTo(centerX, centerY);
                ctx.lineTo(centerX + glyph.offset.x, centerY + glyph.offset.y);
                ctx.setLineDash([3,4]);
                ctx.lineWidth = 1;
                ctx.strokeStyle = rgba(settings.accentColor, 0.45 * alpha);
                ctx.stroke();
                ctx.setLineDash([]);
            }

            ctx.lineWidth = 1;
            ctx.strokeStyle = rgba(settings.accentColor, 0.55 * alpha);
            ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
            ctx.strokeStyle = rgba(settings.accentColor, 0.9 * alpha);
            ctx.fillStyle = rgba(settings.accentColor, 0.9 * alpha);

            [[x1, y1], [x2, y1], [x2, y2], [x1, y2]].forEach(([x, y]) => {
                ctx.fillRect(Math.round(x) - 2, Math.round(y) - 2, 5, 5);
            });

            if (settings.labels){
                const letterWidth = Math.round(glyph.box.x2 - glyph.box.x1);
                const letterHeight = Math.round(glyph.box.y2 - glyph.box.y1);
                const label = `${glyph.char} ${letterWidth} x ${letterHeight}`;

                ctx.font = `10px ui-monospace, monospace`;
                ctx.textAlign = "left";
                ctx.textBaseline = "alphabetic";

                const labelX = Math.max(4, x1);
                const labelY = Math.max(16, y1 - 8);

                ctx.fillStyle = rgba(settings.accentColor, 0.8 * alpha);
                ctx.fillText(label, labelX, labelY);
            }

            ctx.restore();
        };

        const tick = now => {
            raf = 0;
            if(!alive || !visible) return;

            const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
            last = now;
            ensureLayout();

            const sweeping = settings.sweep && !pointer.inside && dragging < 0;
            if(sweeping) clock += dt * settings.speed;
            pulse += dt;

            const targetX = pointer.inside
                ? pointer.x
                : view.left + (view.right - view.left) * (0.5 - 0.5 * Math.cos(clock * 0.45));
            const targetY = pointer.inside
                ? pointer.y
                : view.top + (view.bottom - view.top) * (0.45 + 0.1 * Math.sin(clock * 0.8));

            const active = pointer.inside || sweeping || dragging >= 0;
            if(active && !placed){
                lens.x = targetX;
                lens.y = targetY;
            }
            if(active){
                lens.x = approach(lens.x, targetX, dt, pointer.inside ? 0.05 : 0.22);
                lens.y = approach(lens.y, targetY, dt, pointer.inside ? 0.05 : 0.22);
            }

            placed = active;
            presence = approach(presence, active ? 1 : 0, dt, 0.16);

            glyphs.forEach((glyph, i) => {
                if (i === dragging){
                    glyph.offset.x = approach(glyph.offset.x, pointer.x - grab.x, dt, 0.03);
                    glyph.offset.y = approach(glyph.offset.y, pointer.y - grab.y, dt, 0.03);
                    glyph.velocity.x = glyph.velocity.y = 0;
                    return;
                }

                glyph.velocity.x += (-320 * glyph.offset.x - 22 * glyph.velocity.x) * dt;
                glyph.velocity.y += (-320 * glyph.offset.y - 22 * glyph.velocity.y) * dt;
                glyph.offset.x += glyph.velocity.x * dt;
                glyph.offset.y += glyph.velocity.y * dt;
            });

            const focus = dragging >= 0 ? dragging : pointer.inside ? glyphAt(pointer.x, pointer.y) : -1;
            frameIndex = focus;
            frameAlpha = approach(frameAlpha, focus >= 0 ? 1 : 0, dt, 0.15);

            glyphs.forEach((glyph, i) => {
                const target = i === focus && dragging < 0 ? 1 : 0;
                glyph.outline = approach(glyph.outline, target, dt, 0.1);
            });

            if (focus >= 0){
                const targetGlyph = glyphs[focus];

                const targetFrame = {
                    x1: targetGlyph.box.x1 + targetGlyph.offset.x - 4,
                    y1: targetGlyph.box.y1 + targetGlyph.offset.y - 4,
                    x2: targetGlyph.box.x2 + targetGlyph.offset.x + 4,
                    y2: targetGlyph.box.y2 + targetGlyph.offset.y + 4
                }

                frame.x1 = approach(frame.x1, targetFrame.x1, dt, 0.1);
                frame.x2 = approach(frame.x2, targetFrame.x2, dt, 0.1);
                frame.y1 = approach(frame.y1, targetFrame.y1, dt, 0.1);
                frame.y2 = approach(frame.y2, targetFrame.y2, dt, 0.1);
            }
            
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);

            glyphs.forEach(glyph => {
                const moved = Math.hypot(glyph.offset.x, glyph.offset.y);
                if (moved > 1){
                    ctx.globalAlpha = Math.min(1, moved/24) * 0.55;
                    blit(glyph.dashes);
                    ctx.globalAlpha = 1;
                }
            });

            glyphs.forEach(glyph => {
                ctx.globalAlpha = 1 - glyph.outline;
                blit(glyph.fill, glyph.offset.x, glyph.offset.y);
                
                ctx.globalAlpha = glyph.outline;
                blit(glyph.dashes, glyph.offset.x, glyph.offset.y);

                ctx.globalAlpha = 1;
            });

            drawFrame(frameIndex, frameAlpha, frame);
            raf = requestAnimationFrame(tick);
        };

        const wake = () => {
            if (!raf && alive && visible){
                last = performance.now();
                raf = requestAnimationFrame(tick);
            }
        };

        const resize = () => {
            width = Math.max(1, container.clientWidth);
            height = Math.max(1, container.clientHeight);
            dpr = Math.min(window.devicePixelRatio || 1, 2);

            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
            canvas.style.width = `${width}px`
            canvas.style.height = `${height}px`

            layoutKey = '';
            wake();
        };

        const locate = e => {
            const rect = container.getBoundingClientRect();
            pointer.x = e.clientX - rect.left;
            pointer.y = e.clientY - rect.top;
        }

        const move = e => {
            locate(e);
            pointer.inside = true;
            wake();
        };

        const leave = () => {
            if(dragging<0){
                pointer.inside = false;
                wake();
            }
        };

        const down = e => {
            locate(e);
            pointer.inside = true;

            if(settings.draggable && (e.pointerType !== 'mouse' || e.button === 0)){
                const index = glyphAt(pointer.x, pointer.y);

                if(index >= 0){
                    dragging = index;
                    grab.x = pointer.x - glyphs[index].offset.x;
                    grab.y = pointer.y - glyphs[index].offset.y;
                    container.setPointerCapture(e.pointerId);
                }
            }

            wake();
        };

        const up = e => {
            if (dragging >= 0){
                dragging = -1;
                if(container.hasPointerCapture(e.pointerId)){
                    container.releasePointerCapture(e.pointerId);
                }
            }

            wake();
        };

        container.addEventListener('pointermove', move, {passive: true});
        container.addEventListener('pointerenter', move, {passive: true});
        container.addEventListener('pointerleave', leave, {passive: true});
        container.addEventListener('pointerdown', down, {passive: true});
        container.addEventListener('pointerup', up, {passive: true});
        container.addEventListener('pointercancel', up, {passive: true});

        new ResizeObserver(resize).observe(container);
        resize();
        wake();

        return () => {
            alive = false;
            cancelAnimationFrame(raf);
            container.replaceChildren();
        };
    };

    window.TechText = TechText;
})();

document.addEventListener('DOMContentLoaded', () => {
    // navbar
    const nav = document.getElementById('nav');

    function checkScroll () {
        if(window.scrollY>40){
            nav.classList.add("scrolled");
        } else{
            nav.classList.remove("scrolled");
        }
    }

    window.addEventListener('scroll', checkScroll);
    checkScroll();

    // counter in about section
    const counters = document.querySelectorAll(".statnum");

    const counting = (counter) => {
        const target = +counter.getAttribute("data-target");
        const countstart = +counter.innerText;
        const increment = Math.max(1, target / 100);

        if (countstart < target){
            counter.innerText = Math.ceil(countstart + increment);
            setTimeout(() => counting(counter), 100);
        } else{
            counter.innerText = target;
        }
    };

    const observer = new IntersectionObserver((entries, observer) => {
        entries.forEach(entry => {
            if (entry.isIntersecting){
                counting(entry.target);
                observer.unobserve(entry.target);
            }
        })
    }, {threshold: 0.5});

    counters.forEach(counter => observer.observe(counter));

    // sponsor card popup
    const sponsorCard = document.querySelector(".sponsor-card");
    const sponsorPopup = document.getElementById("sponsor-popup");
    const closePopup = document.getElementById("closepopup");

    sponsorCard.addEventListener("click", () => {
        sponsorPopup.classList.add("active");
    });

    closePopup.addEventListener("click", () => {
        sponsorPopup.classList.remove("active");
    });

    sponsorPopup.addEventListener("click", (event) => {
        if (event.target === sponsorPopup) {
            sponsorPopup.classList.remove("active");
        }
    });

    // timeline
    const timelineItems = document.querySelectorAll(".timeline-item");

    const timelineData = [
        {
            date: "2025",
            title: "Started NOVA Club",
            description: "NOVA Club was founded in 2025 by our current president, Ashlesh Deshmukh. Along with the help of our current Game Dev Lead Tanay Sivakumar and our Vice President Shaurya Upadhyaya, Ashlesh started the club to help students learn and grow in the field of programming and game development. The club was started with the goal of providing students with the resources and support they need to succeed in their programming and game development endeavors with the help of Hack Club."
        },
        {
            date: "2025",
            title: "First Project",
            description: "The first project of NOVA Club was the original club website, which was made by our current Vice President Shaurya Upadhyaya and President Ashlesh Deshmukh. The website was made using HTML, CSS, and JavaScript and was used to showcase the club's projects and events. The website was made to inform students about the club's activities and initiatives."
        },
        {
            date: "2025",
            title: "First Workshop",
            description: "The first workshop of NOVA Club was a workshop on HTML, CSS, and JavaScript known as Boba Drops. The workshop was conducted by our current Vice President Shaurya Upadhyaya along with our President Ashlesh Deshmukh and was attended by students from various grades. The workshop was aimed at teaching students the basics of web development and how to create their first websites. The workshop was a success, helping all the club members gain a better understanding of the subject."
        },
        {
            date: "2026",
            title: "One Year Complete",
            description: "After one year of operation, NOVA Club has successfully completed its first year with numerous projects and events under its belt. The club continues to grow and provide valuable opportunities for students to learn and excel in programming and game development."
        },
        {
            date: "2026",
            title: "Club Website Rework",
            description: "After one year of operation, our President Ashlesh Deshmukh and Vice President Shaurya Upadhyaya decided to rework the club website to make it more user friendly and helpful to our club members as well as students who are interested in joining the club. The new website was made using HTML, CSS, and JavaScript and consists of a new member and admin dashboard, a new project gallery, and an events section. The new website was made to provide students with a better experience and to showcase the club's projects and events in a more organized manner. It helps our club members keep track of their projects, events, and meetings all in one place. The new website was made to be more interactive for our club members and to provide them with a better experience. The new website was made to be more informative for students who are interested in joining the club and to provide them with a better understanding of the club's activities and initiatives."
        }
    ];

    const timelinePopup = document.getElementById("timeline-popup");
    const closeTimelinePopupBtn = document.getElementById("close-timeline-popup");

    const timelinePopupTitle = document.getElementById("timeline-popup-title");
    const timelinePopupDesc = document.getElementById("timeline-popup-desc");
    const timelinePopupDate = document.getElementById("timeline-popup-date");

    const timelineObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
            if(entry.isIntersecting){
                entry.target.classList.add("visible");
                timelineObserver.unobserve(entry.target)
            }
        });
    }, {threshold: 0.4});

    timelineItems.forEach((item, index) => {
        timelineObserver.observe(item);

        item.addEventListener("click", () => {
            const data = timelineData[index];

            timelinePopupTitle.textContent = data.title;
            timelinePopupDate.textContent = data.date;
            timelinePopupDesc.textContent = data.description;

            timelinePopup.classList.add("active");
        });
    });

    function closeTimelinePopup(){
        timelinePopup.classList.remove("active");
    }

    closeTimelinePopupBtn.addEventListener("click", closeTimelinePopup);

    timelinePopup.addEventListener("click", (e) => {
        if(e.target === timelinePopup){
            timelinePopup.classList.remove("active");
        }
    })

    // projects gallery
    const gallery = document.getElementById("projectsGallery");
    const galleryCards = gallery ? Array.from(gallery.querySelectorAll(".gallery-card")) : [];

    let isDragging = false;
    let startX = 0;
    let activeIndex = 0;

    let clickedCard = null;

    const projectPopup = document.querySelector(".projects-popup");
    const closeProjectPopup = document.getElementById("close-projects-popup");

    const popupImage = document.getElementById("popup-project-img");
    const popupTitle = document.querySelector(".project-popup-title");
    const popupCategory = document.querySelector(".project-popup-category");
    const popupDescription = document.querySelector(".project-popup-desc");

    const popupGit = document.getElementById("popup-project-git");
    const popupDemo = document.getElementById("popup-project-link");

    function updateGallery(){
        const total = galleryCards.length;

        galleryCards.forEach((card, index) => {
            let offset = index - activeIndex;
            if(offset > total / 2) offset -= total;
            if(offset < -total / 2) offset += total;

            const distance = Math.abs(offset);

            card.style.transform = `translate(-50%, -50%) translateX(${offset * 320}px) translateZ(${distance * -100}px) scale(${1 - distance * 0.12}) rotateY(${offset * -12}deg)`;
            card.style.opacity = distance > 2 ? "0" : String(1 - distance * 0.05);
            card.style.zIndex = String(total - distance);
            card.style.transition = `transform 0.8s ease, opacity 0.8s ease`;
        });
    }

    function moveGallery(direction){
        activeIndex = (activeIndex + direction + galleryCards.length) % galleryCards.length;
        updateGallery();
    }

    gallery.addEventListener('pointerdown', (e) => {
        startX = e.clientX;
        isDragging = true;
        clickedCard = e.target.closest(".gallery-card");

        gallery.classList.add("dragging");
        gallery.setPointerCapture(e.pointerId)
    });

    gallery.addEventListener('pointerup', (e) => {
        if(!isDragging) return;

        const distance = e.clientX - startX;

        if(Math.abs(distance) > 40){
            moveGallery(distance < 0 ? 1 : -1);
        } else if(clickedCard){
            openProject(clickedCard);
        }

        isDragging = false;
        clickedCard = null;
        gallery.classList.remove("dragging");
    });

    gallery.addEventListener('pointercancel', (e) => {
        isDragging = false;
        gallery.classList.remove("dragging");
    });

    let scrollDelta = 0;
    let scrollTimeout;

    gallery.addEventListener('wheel', (e) => {
        e.preventDefault();

        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        scrollDelta += delta;

        clearTimeout(scrollTimeout);

        scrollTimeout = setTimeout(() => {
            if(Math.abs(scrollDelta) > 25){
                moveGallery(scrollDelta > 0 ? 1 : -1);
            }
        }, 50);
    }, {passive: false});

    function openProject(card){
        const img = card.querySelector("img");
        const title = card.querySelector(".project-title");
        const category = card.querySelector(".project-category");

        popupImage.src = img.src;
        popupTitle.textContent = title.textContent;
        popupCategory.textContent = category.textContent;

        const descriptions = {
            "Scientific Calculator" : "A Scientific Calculator built using HTML, CSS, and JavaScript. It supports basic arithmetic operations, trigonometric functions, logarithmic functions, and more. It comes with a usable display and works exactly like a real scientific calculator. Additionally, the calculator has a feature to change the unit of degree between degrees and radians for different applications.",
            "Graphing Calculator" : "A Graphing Calculator built using HTML, CSS, and JavaScript. It allows users to plot mathematical functions and visualize their graphs. The calculator supports various mathematical functions and provides an interactive interface for exploring mathematical concepts. Users can input equations, adjust zoom and pan across the graph to analyze the  functions through graphical representations.",
            "3D Calculator" : "A 3D Calculator built using HTML, CSS, and JavaScript. It provides a three-dimensional interface for performing calculations and visualizing mathematical concepts in 3D space. The calculator supports various mathematical operations and allows users to explore mathematical functions in a three-dimensional environment. It comes with zoom and pan features to navigate through the 3D plane and analyze mathematical functions from different perspectives.",
            "Math Game" : "A Math Game built using Godot Engine. Inspired by the classic game 'Flappy Bird', this game challenges players to navigate through a series of obstacles while solving math problems. Players must answer math questions correctly to progress through the game, combining fun gameplay with educational content.",
            "Beatbaker" : "A javascript made website that allows users to create beats using a various piano sounds and drum sounds of kick and snare. Users can create their own beats and save them for later by downloading the beat as a .wav file. The website provides an interactive interface for users to experiment with different sounds and create unique beats.",
            "Birthday Guesser" : "A Birthday Guesser built using HTML, CSS, and JavaScript. It is a fun and interactive game that allows users to guess the birthday of a person based on a series of questions. The game uses a simple algorithm to narrow down the date based on the user's responses. It is designed to be entertaining and engaging for users of all ages. Additionally, it comes with a calculator feature to help the user calculate the equations asked by the birthday guesser. Once the user gets the final sum, it uses the algorithm to find the birthday of the person.",
            "Caesar Cipher" : "A Caesar Cipher built using HTML, CSS, and JavaScript. It is a simple encryption technique that shifts the letters of the alphabet by a fixed number of positions. Users can input text and specify the shift value to encrypt or decrypt messages. The Caesar Cipher is a classic example of a substitution cipher and is often used for educational purposes to demonstrate basic cryptography concepts.",
            "Portfolio Website" : "A personal portfolio website built using HTML, CSS, and JavaScript. It showcases the projects, skills and experiences of the developer. The website is designed to be visually appealing and user friendly, providing an overview of the developer's work and achievments. It includes sections for the projects shown, a resume, and contact information. The website is made by one of our Clubs members.",
            "404 Space Runner" : "A 404 Space Runner built using HTML, CSS, and JavaScript using just the html canvas. This is a fun and interactive game that challenges players to navigate through a space themed environment while avoiding and blocking the aliens and their lasers. The players can press shift to activate the shield and block the lasers or simply jump over the aliens. The aim of the game is to keep going as long as you can and try to keep beating your high score. This game was made by one of our club members and is a fun way to pass the time while also being a 404 page for our own club website (the one you are on currently)."
        };

        const projectLinks = {
            "Scientific Calculator" : {
                git: "https://github.com/shauryaupadhyaya/graphy",
                demo: "https://graphycalculator.vercel.app/calc.html"
            },
            "Graphing Calculator" : {
                git: "https://github.com/shauryaupadhyaya/graphy",
                demo: "https://graphycalculator.vercel.app/graphing.html"
            },
            "3D Calculator" : {
                git: "https://github.com/shauryaupadhyaya/graphy",
                demo: "https://graphycalculator.vercel.app/3d.html"
            },
            "Math Game" : {
                git: "https://github.com/shauryaupadhyaya/graphy/tree/ashlesh-game",
                demo: "https://glitch-purge.itch.io/math-flip-graphy"
            },
            "Beatbaker" : {
                git: "https://github.com/shauryaupadhyaya/beatbaker",
                demo: "https://beatbaker.vercel.app/"
            },
            "Birthday Guesser" : {
                git: "https://github.com/nexora-droid/birthday-guesser",
                demo: "https://birthday-guesser.vercel.app/"
            },
            "Caesar Cipher" : {
                git: "https://github.com/nexora-droid/ceaser-cipher",
                demo: "https://ceaser-decrypt-encrypt.vercel.app/"
            },
            "Portfolio Website" : {
                git: "https://github.com/nexora-droid/personal-site",
                demo: "https://ashleshweb.vercel.app/"
            },
            "404 Space Runner" : {
                git: "https://github.com/nexora-droid/Club-Website-V2",
                demo: "https://www.novaclub.dev/404"
            }
        }

        popupDescription.textContent = descriptions[title.textContent] || "More info soon!";

        const links = projectLinks[title.textContent];
        popupGit.href = links.git;
        popupDemo.href = links.demo;

        projectPopup.classList.add("active");
    }

    function closeProject(){
        projectPopup.classList.remove("active");
    }

    closeProjectPopup.addEventListener("click", closeProject);

    projectPopup.addEventListener("click", (e) => {
        if(e.target === projectPopup){
            closeProject();
        }
    });

    updateGallery();

    // member card flipping
    const memberCards = document.querySelectorAll(".membercard");
    
    memberCards.forEach(card => {
        card.addEventListener("click", () => {
            card.classList.toggle("flipped");
        })
    });

    // hero title animation
    TechText('#hero', {
        text: 'Welcome to NOVA Club',
        fontSize: 100,
        color: '#000000',
        draggable: true,
        accentColor: '#000000',
        sweep: false,
        labels: true,
        specks: 15
    });

    // main page section links centering
    document.querySelectorAll('#nav a[href^="#"]').forEach(link => {
        link.addEventListener('click', event => {
            const target = document.querySelector(link.getAttribute('href'));
            if(!target) return;

            event.preventDefault();
            target.scrollIntoView({
                behavior: 'smooth',
                block: 'center',
                inline: 'nearest'
            })
        })
    })
    // support/ticket system
    const msgSend = document.getElementById("contactSubmit");
    msgSend.addEventListener("click", async (e)=> {
        e.preventDefault();
        const msgTitle = document.getElementById("subject");
        const senderEmail = document.getElementById("email");
        const msg = document.getElementById("message");
        const response = await sendMsg(msgTitle.value, senderEmail.value, msg.value);
        msgTitle.value = "";
        senderEmail.value = "";
        msg.value = "";
    })
});

async function sendMsg(subject, email, body) {
    const response = await fetch('/admin/contact', {
        method: 'POST',
        headers: {
            'content-type': 'application/json'
        },
        body: JSON.stringify({
            subject: subject,
            email: email,
            message: body
        })
    })
    console.log('Status: ', response.status);
    console.log('Text: ', response.text);
    const reply = await response.json();
    console.log(reply);
}
const eventCardTemplate = document.getElementById('eventcard-template');
const eventsList = document.getElementById('event-list');
async function populateEvents() {
    const request = await fetch('/admin/events');
    const response = await request.json();
    if (response.success) {
        eventsList.innerHTML = '';
        for (let i = 0; i < response.data.length; i++) {
            const clone = eventCardTemplate.content.cloneNode(true);
            const event = response.data[i];
            clone.querySelector('h3').textContent = event.name;
            clone.querySelector('.eventexplanation').textContent = event.description;
            eventsList.appendChild(clone);
        }
    } else {
        console.log(response)
    }
}
populateEvents();