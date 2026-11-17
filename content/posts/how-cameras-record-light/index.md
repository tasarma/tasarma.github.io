+++
title = "How Cameras Record Light"
description = "An interactive look at how a camera sensor turns light into a picture, and why a tiny hole in a box is enough to form an image."
weight = 1
date = 2026-11-17
draft = true # remove when ready to publish

[taxonomies]
categories = ["3D Computer Vision"]

[extra]
comment = true
scripts = ["sensor.js", "optics.js", "diffraction.js"]
+++

We take billions of photos every day without thinking twice about what happens inside the camera. But if you work with computer vision, sooner or later you need to understand it: almost every 3D reconstruction method starts from a model of how a camera turns the world into a picture.

In this post, I'll build that model step by step, starting from a bare sensor and ending with the simplest camera there is: a box with a hole in it. Most figures are interactive, so drag the sliders and rotate the scenes to see how each piece changes the final image.

This post was inspired by Bartosz Ciechanowski's wonderful interactive article _Cameras and Lenses_[^1]. If you enjoy this one, go read his too.

## Recording Light

### Counting Photons

A digital camera sensor is a grid of tiny light detectors called **photosites**. When a photon hits a photosite, it can knock an electron loose (the photoelectric effect), and the photosite collects that charge. At the end of the exposure, the camera measures how much charge each photosite has collected and turns it into a number: the pixel's brightness.

So the more photons a photosite catches, the brighter its pixel. Press play and watch photons land on a row of eight photosites:

{{ interactive(id="photons", height="320px", caption="Photons land on photosites over time. Each photosite turns its collected charge into a pixel value.", alt="Animation of yellow photons falling into eight photosites. Each photosite fills up with charge, and the pixel below it gets brighter.") }}

Notice that some photosites receive much more light than others. That pattern of light and dark is exactly the image we want to record.

Also notice what happens to the brightest one: a photosite can only hold so much charge (its _full well capacity_). Once it's full, extra photons are simply lost, and the pixel stays at maximum brightness no matter how much more light arrives.

### Exposure

{% character() %}
So we control brightness by how long we collect photons?
{% end %}

Exactly! The **exposure time** (or shutter speed) is how long the sensor collects light. Too short, and the dark areas stay pitch black: the image is **underexposed**. Too long, and the bright areas fill up their photosites: the image is **overexposed**, and those details are gone for good.

Try it on a scene with very bright and very dark parts:

{{ interactive(id="exposure", height="360px", caption="The same scene captured with different exposure times. The histogram shows how the pixel brightnesses are distributed.", alt="A landscape with a bright sun, a house with a lit window and a dark doorway. Changing the exposure time makes it darker or brighter.") }}

There's no exposure time that keeps both the sun and the dark doorway. Real scenes often have a wider range of brightness (_dynamic range_) than a sensor can record at once, so the photographer has to choose what matters.

For the rest of this post, I'll pick an exposure that makes each image look good, unless I say otherwise.

### Seeing Color

There's a catch: a photosite counts photons, but it can't tell their color. A red photon and a blue photon produce the same charge.

To record color, cameras put a tiny color filter on top of each photosite, so it only measures one color: red, green, or blue. The most common layout is the **Bayer filter**, invented by Bryce Bayer at Kodak in 1976[^2]. It repeats a 2×2 pattern with one red, one blue, and **two** green filters. Green gets twice as many because our eyes are most sensitive to green light, which carries most of what we perceive as detail and brightness.

{{ interactive(id="bayer", height="380px", caption="From light to color pixels: each photosite measures one color, and demosaicing fills in the other two.", alt="A grid of 24 by 16 photosites showing the scene, the red, green and blue filters, the measured intensities, and the reconstructed color image.") }}

Step through the modes:
1. **Light reaching the sensor**: the full-color light falling on the grid.
2. **Through the filters**: each photosite only gets its own color.
3. **What is measured**: the sensor only records one number per photosite. This grayscale mosaic is what a camera's _RAW_ file stores.
4. **Demosaiced**: to get a full-color pixel everywhere, the camera estimates the two missing colors at each photosite from its neighbors. This is called **demosaicing**.

Here I used the simplest method: averaging the nearest neighbors of each color. Look closely at sharp edges, like the black and white stripes at the bottom, and you'll see false colors where the guess goes wrong. Real cameras use much smarter algorithms, but they're all still educated guesses.

### Pointing a Sensor at the World

Now we have a sensor that records brightness and color. Let's point it at something. Here is the scene we'll photograph for the rest of this post:

{{ interactive(id="scene", height="360px", caption="Our test scene. Drag to look around.", alt="A 3D scene with a red, a green and a blue sphere, a yellow cube and a white pillar standing on a checkered floor under a blue sky.") }}

What happens if we hold a bare sensor in front of it?

{% character() %}
I'd guess we get a picture of the scene?
{% end %}

Unfortunately not. Every point in the scene reflects light in all directions, so **every** pixel receives light from **every** point it can see. Switch between the two views below: one pixel collects light from the whole scene, and one point in the scene sends light to the whole sensor.

{{ interactive(id="bare-sensor", height="420px", caption="A sensor without any enclosure. Every pixel sees the whole scene, so the recorded image is an even blend of all its colors.", alt="A bare sensor in front of the scene. Colored rays go from many scene points to a single pixel, or from one point to every pixel. The recorded image is a uniform pale blue.") }}

Since all pixels see roughly the same mix of light, they all record roughly the same value: a featureless, blurry wash. To form an image, each pixel must receive light from **only one** part of the scene.

### Putting the Sensor in a Box

The fix is surprisingly simple: put the sensor in a dark box and make a small hole in the front. Now light from a point in the scene can only reach the sensor along a thin bundle of rays passing through the hole, and each pixel only sees a small part of the scene. That's a **pinhole camera** (also known as a _camera obscura_)[^3].

{{ interactive(id="pinhole", height="460px", caption="A pinhole camera. Change the hole's size and its distance from the sensor, and watch the image on the sensor.", alt="A box with a hole in front of the scene. The sensor at the back of the box shows an upside-down image of the scene, which gets blurrier as the hole gets bigger.") }}

There's a lot going on here, so let's go through it.

**The image is upside down.** Rays from the top of the scene pass through the hole and continue downwards to the bottom of the sensor, and rays from the left end up on the right. The image is rotated by 180°. Every camera does this; it just quietly rotates the image back for you. Tick _Rotate image 180°_ to do the same.

**The hole-to-sensor distance sets the field of view.** The blue lines go from the sensor's corners through the hole; they mark the edges of the part of the scene the camera can see. Move the sensor further back, and only a narrower part of the scene fits on it: the image zooms in. Move it closer, and you get a wide-angle view. This distance plays the same role as the _focal length_ of a lens.

**The hole's size sets the sharpness.** Each point in the scene projects to a small disc on the sensor, about as wide as the hole. A big hole makes big discs that overlap: a blurry image. Open the hole all the way and we're back to the bare sensor's wash. A small hole gives a sharp image.

**But a small hole lets in little light.** By default, this figure adjusts its brightness for you, like the exposure time earlier. Tick _Fixed sensitivity_ to keep the sensor's sensitivity constant, and you'll see the real cost: the light reaching the sensor grows with the hole's **area** and drops with the **square** of its distance. Halving the hole's diameter means four times longer exposures. The readout shows this as the _f-number_, the ratio of the distance to the hole's diameter, which photographers use for lenses too. Pinhole cameras typically work around f/100 to f/300, which is why their exposures take seconds to minutes.

**The corners are darker.** Light reaching the edges of the sensor arrives at a slant, so it spreads over a larger area and gets weaker. This _natural vignetting_ roughly follows the cos⁴ law: the brightness falls off with the fourth power of the cosine of the angle at which the light arrives[^4]. It's strongest with a wide field of view, so move the sensor close to the hole to see it clearly. Cameras usually correct it in software; tick _Correct corner darkening_ to do the same.

{% note(clickable=true, hidden=true, header='How this figure is rendered') %}
A real pinhole lets through many rays from slightly different points of the hole. The figure does the same: it renders the scene many times from points spread over the hole's area, each time aiming at the sensor, and averages the results. The more samples, the smoother the blur, which is why big holes take a moment to "develop". Each render ignores diffraction, which we'll get to next.
{% end %}

### How Small Can the Hole Be?

{% character() %}
So should we just make the hole as small as possible?
{% end %}

Not quite! When the hole gets **very** small, light stops behaving like simple straight rays. It spreads out after passing through the hole, an effect called **diffraction**. Even a perfect point of light then lands on the sensor as a small blurry spot (the _Airy disc_[^5]), and the smaller the hole, the **bigger** that spot gets.

So there are two kinds of blur pulling in opposite directions: a big hole blurs because of its size, and a tiny hole blurs because of diffraction.

{{ interactive(id="diffraction", height="340px", caption="Blur from the hole's size and from diffraction. The total blur is smallest somewhere in between.", alt="A log-log chart of blur size against hole diameter. A rising line for the hole's size and a falling line for diffraction meet in a U-shaped total curve with a minimum.") }}

The sharpest image comes from a hole somewhere in the middle, and that sweet spot depends on the distance to the sensor. People have estimated it in slightly different ways: Joseph Petzval suggested √(2·f·λ) in 1857, Lord Rayleigh about 2·√(f·λ), and a later analysis √(2.44·f·λ), where _f_ is the hole-to-sensor distance and _λ_ the wavelength of light[^3]. For a 50 mm deep pinhole camera and green light, they land between about 0.23 and 0.33 mm. The chart uses a simple model, adding the two blurs together, which happens to give the last of these formulas.

### Why Not Stop Here?

A pinhole camera actually works, and people have taken beautiful photos with them. But it has two big problems:

- **It wastes almost all the light.** Even the best pinhole is tiny, so exposures take a long time, and anything that moves turns into a blur.
- **Its sharpness has a hard limit.** Diffraction means we can't make the image sharper just by shrinking the hole.

To do better, we need something that collects light through a **big** opening and still sends the light from each point of the scene to a single point on the sensor. That's exactly what a lens does, and it'll be the topic of a future post.

For 3D computer vision, the pinhole camera is far from a historical curiosity: the _pinhole camera model_ is the mathematical model of a camera that almost every 3D reconstruction method is built on. We'll meet it again.

## Resources
<!-- Footnotes render as a numbered list below this heading (bottom_footnotes in zola.toml) -->
[^1]: [Cameras and Lenses by Bartosz Ciechanowski](https://ciechanow.ski/cameras-and-lenses/)
[^2]: [Wikipedia: Bayer filter](https://en.wikipedia.org/wiki/Bayer_filter)
[^3]: [Wikipedia: Pinhole camera](https://en.wikipedia.org/wiki/Pinhole_camera)
[^4]: [Wikipedia: Vignetting](https://en.wikipedia.org/wiki/Vignetting)
[^5]: [Wikipedia: Airy disk](https://en.wikipedia.org/wiki/Airy_disk)
