+++
title = "Foreign Function Interface (FFI) in Rust, Part 2: Crossing the Boundary"
description = "Call C from Rust and Rust from C, and pass primitives, structs, enums, unions, and slices across the boundary without undefined behavior."
weight = 1
date = 2026-11-17
draft = false # remove when ready to publish

[taxonomies]
categories = ["Rust"]

[extra]
comment = true
+++

In [Part 1](@/posts/ffi_part1.md), we covered the foundations: `unsafe` and safety contracts, references vs raw pointers, `NonNull<T>` and the null-pointer optimization, and `#[repr(C)]`. That last one hinted at something bigger: Rust and C agreeing on a shared contract. Now it's time to put them to work.

## How Does FFI Actually Work?
An FFI is a bridge that lets a program written in one language (say, Rust) call a function written in another (say, C)[^1]. Most languages don't talk to each other directly. Instead, they meet in the middle and expose functions using C's conventions.

What makes FFI possible is the **Application Binary Interface (ABI)**. An ABI is the low-level contract that specifies how compiled programs interact with each other. The contract covers things like how arguments are passed to a function (registers or stack), where the return value goes, and how data is laid out in memory. For example, on x86_64 Linux the first integer argument goes in `rdi`, the second in `rsi`, and the result comes back in `rax`. If the caller and the callee disagree on that, you read garbage. In this sense, the C ABI is the contract that defines how compiled C code interacts with other code at runtime[^2].

{% note(clickable=true, hidden=true, header='One C ABI per Platform') %}
Strictly speaking, there isn't *one* C ABI. Each platform (OS + CPU architecture) defines its own: System V on Linux and macOS, the Microsoft x64 convention on Windows, AAPCS on ARM, and so on. Rust's `extern "C"` simply means "the default ABI chosen by the dominant C compiler for the target"[^4].
{% end %}

Because every major platform documents a C ABI and keeps it stable, it has become the **lingua franca** for language interoperability[^2]. Rust's own ABI, on the other hand, is **not stable**: it can change between compiler versions, and the default `repr(Rust)` struct layout is unspecified. That's exactly why Rust code crossing the boundary uses `extern "C"` and `#[repr(C)]`[^5].

{% note(clickable=true, hidden=true, header='API vs ABI') %}
API (Application **Programming** Interface) and ABI (Application **Binary** Interface) are both contracts that define how software components interact, but at different levels of abstraction.

| Feature | API | ABI |
| :--- | :--- | :--- |
| **Scope** | Source code | Compiled binary / Machine code |
| **Visibility** | Human-readable (headers, documentation) | Machine-readable |
| **Defined By** | Language standards, documentation | Architecture specs, compiler, linker |
| **Failure Mode** | Compilation error | Runtime crash or incorrect behavior |
| **Fix** | Modify and recompile source | Rebuild against a matching library version |

{% end %}

### Calling a C Function From Rust
Let's assume you want to call the C standard library's `time` function from a Rust program.

{% character() %}
Then I need to add the `libc` crate and import the `time` function, right?
{% end %}

{% character(position='left') %}
Nope! You can declare `time` yourself and call it. No `libc` crate needed. On Linux and macOS, Rust's standard library already links the C library, so the linker finds the symbol. You just have to tell Rust what it looks like. Hehe!
{% end %}

{% note(clickable=true, hidden=true, header='Human-Readable Code to Machine Code') %}
CPUs execute binary machine instructions, not human-readable source code. Getting from your code to a running program takes a few stages and for now, you care about what happens during compilation and linking[^3]:
- **Compiler (compilation + assembly):** Checks your code, optimizes it, and translates each source unit into an object file containing machine code. Calls to functions (e.g., `time`) defined elsewhere (e.g., `libc`) aren't **wired up yet**, they sit in the **object file** as named **symbols** waiting to be resolved.

- **Linker:** Takes all your object files plus any needed libraries (like `libc`), arranges them, and resolves those symbol names to actual addresses to produce an executable or library. When you run the program, the OS loader then brings it into memory for the CPU to execute.
{% end %}

To call `time` from Rust, you have to solve two distinct problems:
- **The "What" (Symbol Resolution):** Object files carry a symbol table that only knows names, not signatures. The linker matches those names to addresses.

- **The "How" (Type Signatures):** Because symbol names carry zero type information, the compiler has no idea how many parameters a function expects or what it returns.

This is why Rust requires an **unsafe extern block** (required since the 2024 edition):
```rust, linenos
unsafe extern "C" {
    fn time(t: *mut i64) -> i64;
}

fn main() {
    // SAFETY: `time` accepts a null pointer and only returns the current time.
    let now = unsafe { time(std::ptr::null_mut()) };
    println!("{now}");
}
```
You are essentially making a pinky promise to the compiler: "Trust me, this signature is correct for this symbol." That's also why every call needs an `unsafe` block. If the types or calling convention don't match the actual C implementation, calling it can trigger undefined behavior[^4]. For example, declare `time` as returning `i32` and the compiler won't complain, but on 64-bit Linux and macOS C's `time_t` is 64 bits wide. The result looks fine until 2038, yet you've already broken your promise.

### Turning the Tables: Exposing a Rust Function to C
Interoperability is a two-way street. If you write a high-performance function in Rust and want C code to consume it, you have to stop Rust's compiler from mangling (renaming) the function during compilation.

Combine `extern "C"` with `#[unsafe(no_mangle)]` to keep the exact name so the linker can find it:
```rust, linenos
#[unsafe(no_mangle)]
pub extern "C" fn add_numbers(n: i32, k: i32) -> i32 {
    n + k
}
```
Once compiled into a library (set `crate-type = ["cdylib"]` or `["staticlib"]` under `[lib]` in `Cargo.toml`), C code can declare `int add_numbers(int n, int k);` and call `add_numbers` directly.

## Matching C Primitive Types
Notice that C's `int` became Rust's `i32` in `add_numbers`. That's no accident. When writing Rust bindings, your main job is matching C types to their Rust equivalents. On every desktop, mobile, and server target, C's `int` lines up with Rust's `i32`, so a naive binding looks like this:

```rust, linenos
unsafe extern "C" {
    // int add(int x, int y);
    fn add(x: i32, y: i32) -> i32;
}
```

Because some C types vary depending on the operating system or CPU architecture, Rust provides C type aliases in `std::ffi`[^6]. These aliases automatically match the target platform. For instance, `c_int` is `i16` on 16-bit targets like AVR or MSP430, and `i32` on x86-64. So the portable version of the binding above is:

```rust, linenos
use std::ffi::c_int;

unsafe extern "C" {
    // int add(int x, int y);
    fn add(x: c_int, y: c_int) -> c_int;
}
```

{% note(clickable=true, hidden=true, header='C-to-Rust Primitive Type Mapping') %}
The table below shows how common C types map on common 64-bit targets (Windows, macOS, and Linux on x86-64 or aarch64), along with their Rust aliases:

| C Type | Rust Type | `core::ffi` / `std::ffi` Alias | Notes |
| :--- | :--- | :--- | :--- |
| `char` | `i8` / `u8` | `c_char` | Signedness depends on target: `u8` on Linux aarch64, `i8` elsewhere in this table |
| `signed char` | `i8` | `c_schar` | |
| `unsigned char` | `u8` | `c_uchar` | |
| `short` | `i16` | `c_short` | |
| `unsigned short` | `u16` | `c_ushort` | |
| `int` | `i32` | `c_int` | `i16` on 16-bit targets (e.g., AVR, MSP430) |
| `unsigned int` | `u32` | `c_uint` | |
| `long` | `i64` / `i32` | `c_long` | `i32` on Windows, `i64` on 64-bit Unix |
| `unsigned long` | `u64` / `u32` | `c_ulong` | `u32` on Windows, `u64` on 64-bit Unix |
| `long long` | `i64` | `c_longlong` | |
| `unsigned long long` | `u64` | `c_ulonglong` | |
| `float` | `f32` | `c_float` | |
| `double` | `f64` | `c_double` | |
| `bool` / `_Bool` | `bool` | — | |
| `size_t` | `usize` | — | `c_size_t` exists but is nightly-only |
| `ptrdiff_t` | `isize` | — | `c_ptrdiff_t` exists but is nightly-only |
| `void *` | `*mut c_void` | `c_void` | Use `*const c_void` for read-only pointers |
| `T *` / `const T *` | `*mut T` / `*const T` | — | |
{% end %}

### `c_char` Isn't Always `u8`
A common mistake in hand-written bindings is writing `*const u8` where C expects `const char *`. `c_char` is `i8` on some targets and `u8` on others (see below). So passing `CString::as_ptr()` to a `*const u8` parameter compiles where `c_char` is `u8`, then fails with a type error on x86-64. Use `c_char` in FFI signatures instead:

```text
                       C Header: const char *
                                  │
                                  ▼
                    Rust FFI: *const c_char
                                  │
                 ┌────────────────┴────────────────┐
                 ▼                                 ▼
       c_char = i8 (Signed)              c_char = u8 (Unsigned)
  ┌────────────────────────────┐    ┌────────────────────────────┐
  │ • x86-64 (Linux/macOS/Win) │    │ • aarch64 Linux            │
  │ • aarch64 macOS            │    │ • 32-bit ARM               │
  │ • aarch64 Windows          │    │ • RISC-V                   │
  └────────────────────────────┘    └────────────────────────────┘
```

On the flip side, Rust's standard byte and ASCII APIs such as `b'...'` byte literals, `str::as_bytes`, `CStr::to_bytes`, and `u8::to_ascii_lowercase` work with `u8`. When working with a `c_char` value, cast it to `u8` to run your byte logic, then cast back to `c_char`:

```rust, linenos
use std::ffi::c_char;

#[unsafe(no_mangle)]
pub extern "C" fn upper_char(ch: c_char) -> c_char {
    (ch as u8).to_ascii_uppercase() as c_char
}
```
The `as` cast is lossless: both types are one byte, and it keeps the bit pattern.

## Structs: Lock the Layout With `repr(C)`
Rust does not lock down default struct [layouts](@/posts/ffi_part1.md#memory-layout-size-alignment-and-repr), and it hides the internal representation of types like `String`, `Vec<T>`, slices, tuples, and `Box<dyn Trait>`. Crossing the FFI boundary therefore requires explicit layout guarantees. Annotating a struct with `repr(C)` tells rustc to follow C's layout rules, while the `improper_ctypes` (for `extern` blocks) and `improper_ctypes_definitions` (for `extern "C" fn` definitions) lints help catch fields that cannot safely cross into C[^7].

Let's bring back the `SensorRecord` from Part 1, this time with its C counterpart side by side:

```c, linenos
struct SensorRecord {
  bool active;
  uint32_t reading;
  uint8_t category;
};
```

```rust, linenos
#[repr(C)]
pub struct SensorRecord {
    active: bool,
    reading: u32,
    category: u8,
}
```

### Choosing Safe Field Types
To keep a struct valid across FFI, every field must have a compatible representation, and this rule applies recursively. A `#[repr(C)]` struct with a `String` inside is still not FFI-safe. Safe field types include:

- Primitive types and raw pointers.
- Nested `repr(C)` structs, and C-compatible enums or unions (covered [below](#enums-and-unions)).
- Fixed-size arrays `[T; N]`.
- Nullable pointer Options, including `Option<NonNull<T>>`, `Option<&T>`, and `Option<extern "C" fn(...)>`, which represent `None` as a null pointer within a single pointer's footprint.

### By Value or by Pointer?
Once your struct layout matches C, decide how functions should receive or return it. Passing **by value** gives the callee its own copy and avoids lifetime or shared-mutation concerns. Passing **by pointer** makes more sense when the struct is large or C must modify it, but it brings those lifetime and aliasing concerns back.

```rust, linenos
#[unsafe(no_mangle)]
pub extern "C" fn is_active(record: SensorRecord) -> bool {
    record.active
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn reset_reading(record: *mut SensorRecord) {
    // SAFETY: the caller guarantees `record` points to a valid,
    // aligned `SensorRecord` that nothing else accesses during the call.
    unsafe { (*record).reading = 0 };
}
```

### Zero-Overhead Wrappers with `#[repr(transparent)]`
When you only need a lightweight wrapper around a single value, `#[repr(transparent)]` is the right tool. A single-field `#[repr(C)]` struct already matches its field's size and alignment, but some ABIs pass a struct differently from the bare value inside it. `#[repr(transparent)]` additionally guarantees the same function-call ABI as that field:

```rust, linenos
#[repr(transparent)]
pub struct Celsius(f32); // crosses the boundary exactly like a C `float`
```

## Enums and Unions
Rust enums are full sum types whose variants can carry payloads, whereas C enums are essentially named integers. Only payload-free Rust enums map onto C enums; when variants carry data, C typically pairs an integer tag with a union. So this section covers payload-free enums, raw unions, and the tag-plus-union combo C uses for data-carrying variants.

### Payload-Free Enums: Validate Incoming Values
At runtime, a payload-free Rust enum is represented by its discriminant, the integer identifying which variant is active. Adding `#[repr(C)]` tells Rust to give that discriminant the size a C compiler would choose for the equivalent enum.

Even with `repr(C)`, C is permissive: any integer can be assigned to a C enum type. Rust requires an enum value to match one of its declared variants, so receiving an unexpected discriminant directly in a Rust enum is undefined behavior. Instead, declare the FFI function with an integer return type and validate it using `TryFrom`:

```rust, linenos
use std::ffi::c_int;

#[repr(C)]
#[derive(Debug, PartialEq, Eq)]
pub enum LogLevel {
    Info = 0,
    Warn = 1,
    Error = 2,
}

unsafe extern "C" {
    fn current_log_level() -> c_int;
}

impl TryFrom<c_int> for LogLevel {
    type Error = c_int;

    fn try_from(code: c_int) -> Result<Self, c_int> {
        match code {
            0 => Ok(LogLevel::Info),
            1 => Ok(LogLevel::Warn),
            2 => Ok(LogLevel::Error),
            unknown => Err(unknown),
        }
    }
}

pub fn read_log_level() -> Result<LogLevel, c_int> {
    // SAFETY: `current_log_level` takes no arguments and has no
    // preconditions; the declared signature matches the C header.
    let raw = unsafe { current_log_level() };
    LogLevel::try_from(raw)
}
```

Here `LogLevel` never actually crosses the boundary, since the FFI function returns a plain `c_int`. The `#[repr(C)]` and explicit discriminants matter for the other direction: passing a `LogLevel` **to** C. That direction is always safe, because a Rust enum always holds a valid variant. In short: Rust → C is safe, C → Rust needs validation.

### Unions: Safe Writes, Unsafe Reads
A Rust union works like a C union: all fields start at offset 0, and the union is as large as its largest field (rounded up to its strictest alignment). Mark any union that crosses the boundary `#[repr(C)]`, since the default layout isn't guaranteed to match C's[^7]:

```rust, linenos
#[repr(C)]
pub union IntOrFloat {
    pub i: u32,
    pub f: f32,
}
```

Because a union tracks no runtime tag, it does not know which field holds a valid value. Writing a field is safe because it just overwrites raw bytes: union fields can't have destructors, so there's never an old value to drop. Reading a field is unsafe because you are asserting the bytes are valid for that field's type[^8]. For `IntOrFloat`, every bit pattern happens to be a valid `u32` and a valid `f32`, but the compiler can't know that in general. With a `bool` field, most bit patterns would be undefined behavior.

That's why C rarely uses a bare union on its own: it pairs it with a tag that says which field is live.

### Tagged Unions: Translate in One Place
C frequently combines an integer tag and a union inside a struct, relying on programmer convention to keep the tag and active union field in sync:

```c, linenos
struct Packet {
  int kind; /* PACKET_ID or PACKET_LATENCY */
  union {
    int64_t id;
    double latency;
  } payload;
};
```

To handle this cleanly in Rust, mirror that structure with a `repr(C)` struct and union, and keep the tag as `c_int`. Then convert into a safe Rust enum in one central place by reading only the field indicated by the tag.

```rust, linenos
use std::ffi::c_int;

pub const PACKET_ID: c_int = 0;
pub const PACKET_LATENCY: c_int = 1;

#[repr(C)]
pub union CPacketPayload {
    pub id: i64,
    pub latency: f64,
}

#[repr(C)]
pub struct CPacket {
    pub kind: c_int,
    pub payload: CPacketPayload,
}

pub enum Packet {
    Id(i64),
    Latency(f64),
}

fn read_packet(packet: &CPacket) -> Option<Packet> {
    // SAFETY: each arm reads only the field that `kind` marks as active.
    match packet.kind {
        PACKET_ID => Some(Packet::Id(unsafe { packet.payload.id })),
        PACKET_LATENCY => Some(Packet::Latency(unsafe { packet.payload.latency })),
        _ => None,
    }
}
```
Unrecognized tags turn into `None` rather than undefined behavior, giving the rest of your program a `Packet` whose tag and payload cannot drift out of sync.

{% note(clickable=true, hidden=true, header='Can Rust Build This Layout Itself?') %}
Yes. Since [RFC 2195](https://rust-lang.github.io/rfcs/2195-really-tagged-unions.html), putting `#[repr(C)]` on an enum with fields gives it exactly the tag-plus-union shape of `CPacket`[^7]. It's handy for sending data *to* C, but for data coming *from* C the same invalid-tag problem applies, so translating by hand stays the safe option.
{% end %}

Going from a Rust enum to C just means setting the tag and writing the variant's value into the matching union field, which is safe:
```rust, linenos
fn to_c_packet(packet: Packet) -> CPacket {
    match packet {
        Packet::Id(id) => CPacket {
            kind: PACKET_ID,
            payload: CPacketPayload { id },
        },
        Packet::Latency(latency) => CPacket {
            kind: PACKET_LATENCY,
            payload: CPacketPayload { latency },
        },
    }
}
```

## Slices: Pointer Plus Length
So far, every value you've passed has had a fixed size. Slices are different: their length is only known at runtime. C does not have a slice type. Instead, C functions usually receive a pointer to an array and its length separately:
```c, linenos
int sum_values(const int *values, size_t count);
```
A Rust slice reference (`&[T]`) bundles a pointer and a length into one value, along with guarantees about the memory it points to. That two-part shape has no C equivalent, so `&[T]` isn't FFI-safe, and the `improper_ctypes` lint warns if you put it in an `extern "C"` signature.

### C Pointers to Rust Slices
Rust provides two functions in `std::slice` for this[^9]:
- `from_raw_parts()` creates an immutable slice.
- `from_raw_parts_mut()` creates a mutable slice.

Before creating a slice, make sure that:
- The pointer is non-null and properly aligned, even when the length is zero.
- The memory contains the requested number of initialized elements.
- The entire memory range belongs to a single allocation.
- The memory remains valid for the slice's entire lifetime.
- Nothing else mutates the memory while the slice exists (for `from_raw_parts_mut`, nothing else may access it at all).
- The total size in bytes (`len * size_of::<T>()`) does not exceed `isize::MAX`.

These are `from_raw_parts`'s safety contract, which [Part 1](@/posts/ffi_part1.md#safety-contracts) taught you to read.

What could be tricky is that C allows `NULL` pointers with a length of `0` to mean an empty list. Rust doesn't: `from_raw_parts()` requires a non-null pointer even for empty slices.

A small helper handles the empty case before calling `from_raw_parts`:
```rust, linenos
use std::slice;

/// # Safety
///
/// When `len` is non-zero, `ptr` and `len` must satisfy the requirements
/// of [`slice::from_raw_parts`] for `'a`.
pub unsafe fn slice_from_c_ptr<'a, T>(ptr: *const T, len: usize) -> &'a [T] {
    if len == 0 {
        return &[];
    }

    // SAFETY: `len` is non-zero, and the caller guarantees `ptr` meets
    // `slice::from_raw_parts` requirements for `'a`.
    unsafe { slice::from_raw_parts(ptr, len) }
}
```
The caller is still responsible for ensuring that the pointer and length describe valid memory; the helper only removes the NULL-with-zero-length trap.

Now the `sum_values` function from the start of this section can be written in Rust:
```rust, linenos
use std::ffi::c_int;

#[unsafe(no_mangle)]
pub unsafe extern "C" fn sum_values(values: *const c_int, count: usize) -> c_int {
    // SAFETY: the C caller guarantees `values`/`count` describe a valid array.
    let values = unsafe { slice_from_c_ptr(values, count) };
    values.iter().fold(0, |acc, &v| acc.wrapping_add(v))
}
```
It uses `wrapping_add` rather than `.sum()`, because an overflow panic in a debug build would abort the process at the `extern "C"` boundary.

### Rust Slices to C
Passing a slice to C is more direct. Use `as_ptr()` for read-only data or `as_mut_ptr()` when C needs to modify it, and pass `len()` alongside. For example, a C function might look like this:
```c, linenos
void boost_samples(int32_t *samples, size_t len, int32_t gain);
```
Its Rust declaration is:

```rust, linenos
unsafe extern "C" {
    fn boost_samples(samples: *mut i32, len: usize, gain: i32);
}

pub fn apply_gain(samples: &mut [i32], gain: i32) {
    let len = samples.len();
    let ptr = samples.as_mut_ptr();

    // SAFETY: `ptr` and `len` come from a valid `&mut [i32]`, nothing else
    // accesses `samples` during the call, and `boost_samples` only touches
    // the first `len` elements and doesn't keep the pointer.
    unsafe { boost_samples(ptr, len, gain) };
}
```
Keep two details in mind:
- **Dangling empty pointers:** An empty slice's pointer is non-null but does not point to real memory. C code that checks `ptr != NULL` instead of `len != 0` and then reads `ptr[0]` reads garbage or crashes.
- **Borrowed, not owned:** Sending a slice only lends memory for the call. There is no `into_raw_parts` on slices because slices do not own allocations.

### Rule of Thumb: Validate What Comes In, Lend What Goes Out
Anything C hands you (enum discriminants, union tags, pointer-and-length pairs) is just bits until you check it, so convert it into a Rust type in one place and reject what doesn't fit. Anything you hand C is only lent for the duration of the call. If C keeps a pointer after the call returns, the contract is broken, and no `unsafe` block on the Rust side can fix that.

## Opaque Types
An opaque type is a type whose internal structure is hidden from the other language. Instead of passing the actual object, you pass a pointer to it. This is useful when a type's memory layout is not **guaranteed** to match between Rust and C, such as Rust's `Vec` or C's `FILE`, or when you want to keep a type's invariants private.

- **Rust type behind a C handle:** Rust defines and owns the object, while C only holds a pointer and interacts with it through exported functions.

- **C type behind a Rust handle:** A C library owns and creates the object, while Rust treats it as an opaque type without knowing its internal layout.

For the first case, Rust allocates the object with `Box` and hands C a raw pointer. C gets a matching function to give it back:

```rust, linenos
pub struct Counter {
    hits: Vec<u32>, // not repr(C): C never sees inside
}

#[unsafe(no_mangle)]
pub extern "C" fn counter_new() -> *mut Counter {
    Box::into_raw(Box::new(Counter { hits: Vec::new() }))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn counter_free(counter: *mut Counter) {
    if !counter.is_null() {
        // SAFETY: `counter` came from `counter_new` and is freed only once.
        drop(unsafe { Box::from_raw(counter) });
    }
}
```

On the C side, an incomplete struct declaration is enough. C can hold and pass the pointer, but it can't look inside:

```c, linenos
typedef struct Counter Counter;

Counter *counter_new(void);
void counter_free(Counter *counter);
```

For the second case, declare the C type in Rust as a zero-sized `#[repr(C)]` struct. The `PhantomData` marker stops Rust from assuming the type is `Send`, `Sync`, or `Unpin`[^5]:

```rust, linenos
use std::marker::{PhantomData, PhantomPinned};

#[repr(C)]
pub struct Sensor {
    _data: (),
    _marker: PhantomData<(*mut u8, PhantomPinned)>,
}

unsafe extern "C" {
    // Sensor *sensor_open(void);
    fn sensor_open() -> *mut Sensor;
    // void sensor_close(Sensor *sensor);
    fn sensor_close(sensor: *mut Sensor);
}
```
Rust has a dedicated syntax for this, `extern { type Sensor; }`, but it's still unstable.

The key concept is **ownership**: one side creates and owns the object, and the other accesses it through a pointer. Every object must be released exactly once, by the side that allocated it. Never pass a `Box` to C's `free()`, and never call `Box::from_raw` on a pointer that came from `malloc`. Pointers must never be used after the underlying object has been destroyed.

## Generating Bindings Instead of Writing Them
Hand-written bindings drift out of sync with the code they describe. Let tools generate them for you.

### Calling C from Rust with [bindgen](https://github.com/rust-lang/rust-bindgen)
`bindgen` is a Rust tool that generates Rust bindings from C (and some C++) header files. You usually call it inside a crate's `build.rs` build script during compilation. There's also a CLI (`cargo install bindgen-cli`) if you'd rather generate the bindings once and commit them[^11].

Under the hood, bindgen parses your C headers with `libclang`, so you need it installed. It then outputs matching Rust code. That generated code includes `extern` blocks, `repr(C)` structs, and constants.

Keeping your C headers as the single source of truth saves you from writing and maintaining repetitive FFI code by hand. When a C header changes, bindgen updates the generated Rust declarations automatically instead of leaving them out of sync.

Say `c_src/sensor.h` declares:
```c, linenos
int sensor_add(int a, int b);
```

Add `bindgen`, plus `cc` to compile the C code, as build dependencies:
```toml, linenos
[build-dependencies]
bindgen = "0.73"
cc = "1"
```

Then generate the bindings in `build.rs`:
```rust, linenos
use std::env;
use std::path::PathBuf;

fn main() {
    // Compile `sensor.c` and link it into this crate
    cc::Build::new().file("c_src/sensor.c").compile("sensor");

    let bindings = bindgen::Builder::default()
        .header("c_src/sensor.h")
        // Tell Cargo to re-run when headers change
        .parse_callbacks(Box::new(bindgen::CargoCallbacks::new()))
        .generate()
        .expect("Failed to generate bindings for sensor.h");

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR is not set"));
    bindings
        .write_to_file(out_dir.join("bindings.rs"))
        .expect("Failed to write generated bindings");
}
```
bindgen only generates *declarations*. Without the `cc` line (or a `cargo:rustc-link-lib` instruction for a prebuilt library), the build fails at the link step.

This writes the generated file into the crate’s `OUT_DIR` (usually `target/<debug or release>/build/<crate name and hash>/out`).

You can then pull this generated file into your crate with the `include!` macro like so:
```rust, linenos
mod sys {
    // Generated code keeps C's naming style
    #![allow(non_upper_case_globals, non_camel_case_types, non_snake_case)]
    include!(concat!(env!("OUT_DIR"), "/bindings.rs"));
}

pub fn add(a: i32, b: i32) -> i32 {
    // SAFETY: `sensor_add` takes two plain integers and has no preconditions.
    unsafe { sys::sensor_add(a, b) }
}
```

{% note(clickable=true, hidden=true, header='Tip') %}
To see what bindgen produced, open `bindings.rs` in `OUT_DIR`. Or run `cargo expand`, which requires [cargo-expand](https://github.com/dtolnay/cargo-expand) and a nightly toolchain.
{% end %}

### Generating C Headers from Rust with [cheadergen](https://github.com/LukeMathWalker/officina/tree/main/cheadergen)
With `bindgen` you generated the Rust declarations for calling C. Now go the other way: `cheadergen` (C Header Generator, the inverse of `bindgen`) generates C headers from Rust libraries that expose a C-compatible API.

As covered earlier, `extern "C"` sets the C calling convention and `#[unsafe(no_mangle)]` keeps the symbol name predictable for the linker. cheadergen skips any function missing either, and refuses to emit structs without `#[repr(C)]`.

You start by annotating your FFI-facing functions (and `repr(C)` types) in Rust:
```rust, linenos
#[repr(C)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[unsafe(no_mangle)]
pub extern "C" fn distance(a: Point, b: Point) -> f64 {
    ((a.x - b.x).powi(2) + (a.y - b.y).powi(2)).sqrt()
}
```
Your crate also needs `crate-type = ["staticlib"]` under `[lib]`. Install the CLI with `cargo install --locked cheadergen_cli`, then generate the C header from your crate root:
```sh
cheadergen generate --output-dir include
```
cheadergen reads type information from `cargo doc --output-format=json`, which only exists on nightly. You don't have to make nightly your default toolchain, but a pinned nightly must be installed. If it's missing, cheadergen tells you which one to add[^12].

The generated header (named after your crate) then contains:
```c, linenos
typedef struct {
    double x;
    double y;
} Point;

double distance(Point a, Point b);
```

{% note(clickable=true, hidden=true, header='Why not `cbindgen`') %}
[cbindgen](https://github.com/mozilla/cbindgen) (created in 2017) is the long-established default, used by projects like Firefox. It parses Rust source directly with `syn`. cheadergen's authors argue that this approach can drift from rustc, require manual workarounds, and silently skip unsupported items. `cheadergen` relies on `rustdoc-json` instead, keeping type resolution aligned with the compiler and surfacing clearer diagnostics[^10]. It's also much younger (0.3.x), so weigh maturity against those benefits.
{% end %}

## Conclusion
Every value that crosses between Rust and C rides on a contract the compiler can't check. Here's how you keep it honest:

- **Give foreign symbols a signature:** `unsafe extern "C"` blocks describe C functions; `extern "C"` plus `#[unsafe(no_mangle)]` exposes yours.
- **Use `core::ffi` aliases:** `c_int` and `c_char` follow the target; hard-coded `i32` and `u8` only follow your machine.
- **Lock the layout:** `#[repr(C)]` for structs, enums, and unions, and `#[repr(transparent)]` for single-value wrappers.
- **Validate what C sends:** take discriminants, tags, and pointer-length pairs as raw values and convert them in one place.
- **Hide what doesn't fit:** pass an opaque pointer, and free it on the side that created it.
- **Generate the boilerplate:** `bindgen` and `cheadergen` keep signatures in sync with the source of truth.

Tools can generate the signatures, but not the contract. Who frees a pointer, how long a borrow lives, and which values C may send are still yours to get right.
<!-- AUTHOR CHECK: if Part 3 is planned (strings, ownership, panics at the boundary), add one line pointing to it. -->

## Resources
[^1]: [Foreign function interface](https://en.wikipedia.org/wiki/Foreign_function_interface)
[^2]: [Application binary interface](https://en.wikipedia.org/wiki/Application_binary_interface)
[^3]: [The Invisible Pipeline: A Guide to Compilation, Linking, and Execution](https://medium.com/@Espress0/the-invisible-pipeline-a-guide-to-compilation-linking-and-execution-280862202770)
[^4]: [External blocks](https://doc.rust-lang.org/reference/items/external-blocks.html#abi)
[^5]: [The Rustonomicon: Foreign Function Interface](https://doc.rust-lang.org/nomicon/ffi.html)
[^6]: [Module `core::ffi`](https://doc.rust-lang.org/core/ffi/index.html)
[^7]: [Type layout: Representations](https://doc.rust-lang.org/reference/type-layout.html#representations)
[^8]: [Unions](https://doc.rust-lang.org/reference/items/unions.html)
[^9]: [Function `std::slice::from_raw_parts`](https://doc.rust-lang.org/std/slice/fn.from_raw_parts.html)
[^10]: [Exposing Rust to C with cheadergen](https://progressive-web-apps-workshop.simplabs.com/c-to-rust-migration-book/course/02_basics/09_cheadergen)
[^11]: [The bindgen User Guide](https://rust-lang.github.io/rust-bindgen/)
[^12]: [cheadergen: Installation](https://cheadergen.com/getting-started/install.html)
